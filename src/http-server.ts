#!/usr/bin/env node

import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client, GatewayIntentBits, ChannelType } from 'discord.js';
import { z } from 'zod';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  isInitializeRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'node:crypto';

// Configuration schema
const ConfigSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'Discord token is required'),
  PORT: z.string().default('8001'),
});

// Input schemas for tools (same as stdio version)
const SendMessageSchema = z.object({
  channelId: z.string(),
  content: z.string(),
});

const GetMessagesSchema = z.object({
  channelId: z.string(),
  limit: z.number().min(1).max(100).optional().default(10),
});

const GetChannelInfoSchema = z.object({
  channelId: z.string(),
});

const GetServerInfoSchema = z.object({
  serverId: z.string(),
});

const ListMembersSchema = z.object({
  serverId: z.string(),
  limit: z.number().min(1).max(1000).optional().default(100),
});

const SESSION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const SESSION_CLEANUP_INTERVAL_MS = 60 * 1000; // 1 minute

class DiscordMCPHttpServer {
  private app: express.Application;
  private discordClient: Client;
  private isReady = false;
  private transports = new Map<string, { transport: StreamableHTTPServerTransport, lastActivity: number }>();
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    this.app = express();
    this.setupExpress();

    this.discordClient = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
      ],
    });

    this.setupDiscordClient();
    this.cleanupInterval = setInterval(this.cleanupInactiveSessions.bind(this), SESSION_CLEANUP_INTERVAL_MS);
  }

  private cleanupInactiveSessions() {
    const now = Date.now();
    console.log('Running session cleanup...');
    for (const [sessionId, sessionData] of this.transports.entries()) {
      if (now - sessionData.lastActivity > SESSION_TIMEOUT_MS) {
        console.log(`Closing inactive session ${sessionId} due to timeout.`);
        sessionData.transport.close(); // This will trigger the onclose event
        this.transports.delete(sessionId); // Also remove it here to be safe
      }
    }
  }

  private setupExpress() {
    this.app.use(cors({
      origin: '*', // Configure this properly for production
      credentials: true,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'mcp-session-id']
    }));
    
    // Explicitly parse JSON for all requests with a wider type match
    this.app.use(express.json({ 
      type: ['application/json', 'text/plain'],             // Handle cases where Content-Type might be plain text
      limit: '10mb'
    }));
    
    this.app.all('/mcp', async (req: Request, res: Response) => {
      const sessionId = req.headers['mcp-session-id'] as string | undefined;
      console.log(`MCP ${req.method} request received at /mcp (Session: ${sessionId || 'new'})`);
      
      if (req.method === 'POST') {
        console.log(`Headers: ${JSON.stringify(req.headers)}`);
        console.log(`Body received: ${req.body ? 'Yes' : 'No'}`);
        if (req.body) {
          console.log(`Body content: ${JSON.stringify(req.body)}`);
        }
      }

      try {
        // Update activity timestamp for any request on an existing session
        if (sessionId && this.transports.has(sessionId)) {
          this.transports.get(sessionId)!.lastActivity = Date.now();
        }

        if (req.method === 'POST') {
          if (sessionId && this.transports.has(sessionId)) {
            console.log(`Processing POST message for session: ${sessionId}`);
            await this.transports.get(sessionId)!.transport.handleRequest(req, res, req.body);
          } else if (!sessionId && isInitializeRequest(req.body)) {
            console.log('Establishing new MCP session via Streamable HTTP');
            
            const server = new Server(
              { name: 'discord-mcp-server-http', version: '1.0.0' },
              { capabilities: { tools: {}, resources: {} } }
            );
            this.setupMCPHandlers(server);

            const transport = new StreamableHTTPServerTransport({
              sessionIdGenerator: () => randomUUID(),
              onsessioninitialized: (id) => {
                console.log(`Session initialized with ID: ${id}`);
                this.transports.set(id, { transport, lastActivity: Date.now() });
              }
            });

            transport.onclose = () => {
              const sid = transport.sessionId;
              if (sid) {
                console.log(`Transport closed for session ${sid}, removing from map`);
                this.transports.delete(sid);
              }
            };

            await server.connect(transport as any);
            await transport.handleRequest(req, res, req.body);
          } else {
            console.warn('Bad POST request: No session ID or not an initialize request');
            res.status(400).json({
              jsonrpc: '2.0',
              error: {
                code: -32000,
                message: 'Bad Request: No valid session ID provided, session expired, or not a valid initialize request'
              },
              id: req.body?.id || null
            });
          }
        } else if (req.method === 'GET' || req.method === 'DELETE') {
          if (sessionId && this.transports.has(sessionId)) {
            console.log(`${req.method} request for session: ${sessionId}`);
            await this.transports.get(sessionId)!.transport.handleRequest(req, res);
          } else {
            console.warn(`Bad ${req.method} request: Missing or invalid session ID: ${sessionId}`);
            res.status(400).send(`Invalid or missing session ID: ${sessionId}`);
          }
        } else if (req.method === 'OPTIONS') {
            res.status(204).send();
        } else {
          res.status(405).send('Method Not Allowed');
        }
      } catch (error) {
        console.error(`Error handling ${req.method} at /mcp:`, error);
        if (!res.headersSent) {
          const errorResponse = {
            jsonrpc: '2.0' as const,
            error: {
              code: ErrorCode.InternalError,
              message: 'Internal server error',
              data: { details: error instanceof Error ? error.message : String(error) }
            },
            id: req.body?.id ?? null
          };
          res.status(500).json(errorResponse);
        }
      }
    });

    // Root endpoint as a landing page or info
    this.app.get('/', (req: Request, res: Response) => {
      res.json({
        name: 'Discord MCP Server',
        version: '1.0.0',
        transport: 'streamable-http',
        endpoint: '/mcp',
        health: '/health',
        info: '/info'
      });
    });

    // Health check endpoint
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({ 
        status: 'ok', 
        discord: this.isReady ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString()
      });
    });

    // Get server info endpoint for web clients
    this.app.get('/info', (req: Request, res: Response) => {
      res.json({
        name: 'Discord MCP Server (HTTP)',
        version: '1.0.0',
        description: 'MCP server for Discord API integration with Streamable HTTP transport',
        endpoints: {
          mcp: '/mcp',
          health: '/health',
          info: '/info'
        },
        transport: 'streamable-http',
        ready: this.isReady
      });
    });
  }

  private setupDiscordClient() {
    this.discordClient.once('clientReady', (client) => {
      console.log(`Discord bot ready! Logged in as ${client.user.tag}`);
      this.isReady = true;
    });

    this.discordClient.on('error', (error) => {
      console.error('Discord client error:', error);
    });
  }

  private setupMCPHandlers(server: Server) {
    // Copy the same handlers from index.ts
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'send_message',
            description: 'Send a message to a Discord channel',
            inputSchema: {
              type: 'object',
              properties: {
                channelId: { type: 'string', description: 'The ID of the channel to send the message to' },
                content: { type: 'string', description: 'The content of the message to send' },
              },
              required: ['channelId', 'content'],
            },
          },
          {
            name: 'get_messages',
            description: 'Get recent messages from a Discord channel',
            inputSchema: {
              type: 'object',
              properties: {
                channelId: { type: 'string', description: 'The ID of the channel to get messages from' },
                limit: { type: 'number', description: 'Number of messages to retrieve (1-100)', minimum: 1, maximum: 100, default: 10 },
              },
              required: ['channelId'],
            },
          },
          {
            name: 'get_channel_info',
            description: 'Get information about a Discord channel',
            inputSchema: {
              type: 'object',
              properties: {
                channelId: { type: 'string', description: 'The ID of the channel to get information about' },
              },
              required: ['channelId'],
            },
          },
          {
            name: 'get_server_info',
            description: 'Get information about a Discord server/guild',
            inputSchema: {
              type: 'object',
              properties: {
                serverId: { type: 'string', description: 'The ID of the server/guild to get information about' },
              },
              required: ['serverId'],
            },
          },
          {
            name: 'list_servers',
            description: 'List all Discord servers the bot is connected to',
            inputSchema: { type: 'object', properties: {} },
          },
          {
            name: 'list_channels',
            description: 'List all channels in a Discord server',
            inputSchema: {
              type: 'object',
              properties: {
                serverId: { type: 'string', description: 'The ID of the server to list channels from' },
              },
              required: ['serverId'],
            },
          },
          {
            name: 'list_members',
            description: 'List all members in a Discord server',
            inputSchema: {
              type: 'object',
              properties: {
                serverId: { type: 'string', description: 'The ID of the server to list members from' },
                limit: { type: 'number', description: 'Number of members to retrieve (1-1000)', minimum: 1, maximum: 1000, default: 100 },
              },
              required: ['serverId'],
            },
          },
        ],
      };
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (!this.isReady) {
        throw new McpError(ErrorCode.InternalError, 'Discord client is not ready');
      }

      try {
        switch (request.params.name) {
          case 'send_message':
            return await this.handleSendMessage(request.params.arguments);
          case 'get_messages':
            return await this.handleGetMessages(request.params.arguments);
          case 'get_channel_info':
            return await this.handleGetChannelInfo(request.params.arguments);
          case 'get_server_info':
            return await this.handleGetServerInfo(request.params.arguments);
          case 'list_servers':
            return await this.handleListServers();
          case 'list_channels':
            return await this.handleListChannels(request.params.arguments);
          case 'list_members':
            return await this.handleListMembers(request.params.arguments);
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
        }
      } catch (error) {
        if (error instanceof McpError) throw error;
        throw new McpError(ErrorCode.InternalError, `Tool execution failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });

    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      return {
        resources: [
          {
            uri: 'discord://servers',
            name: 'Discord Servers',
            description: 'List of all Discord servers the bot is connected to',
            mimeType: 'application/json',
          },
        ],
      };
    });

    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      if (!this.isReady) {
        throw new McpError(ErrorCode.InternalError, 'Discord client is not ready');
      }

      if (request.params.uri === 'discord://servers') {
        const servers = this.discordClient.guilds.cache.map(guild => ({
          id: guild.id,
          name: guild.name,
          memberCount: guild.memberCount,
          ownerId: guild.ownerId,
        }));

        return {
          contents: [
            {
              uri: request.params.uri,
              mimeType: 'application/json',
              text: JSON.stringify(servers, null, 2),
            },
          ],
        };
      }

      throw new McpError(ErrorCode.InvalidRequest, `Unknown resource: ${request.params.uri}`);
    });
  }

  // Tool handlers (copy from index.ts)
  private async handleSendMessage(args: any) {
    const { channelId, content } = SendMessageSchema.parse(args);
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel || !('send' in channel)) {
      throw new McpError(ErrorCode.InvalidRequest, 'Channel not found or is not a text channel');
    }
    const message = await channel.send(content);
    return { content: [{ type: 'text', text: `Message sent successfully! Message ID: ${message.id}` }] };
  }

  private async handleGetMessages(args: any) {
    const { channelId, limit } = GetMessagesSchema.parse(args);
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel || !('messages' in channel)) {
      throw new McpError(ErrorCode.InvalidRequest, 'Channel not found or is not a text channel');
    }
    const messages = await channel.messages.fetch({ limit });
    const messageData = messages.map(msg => ({
      id: msg.id,
      content: msg.content,
      author: { id: msg.author.id, username: msg.author.username, displayName: msg.author.displayName },
      createdAt: msg.createdAt.toISOString(),
      editedAt: msg.editedAt?.toISOString() || null,
    }));
    return { content: [{ type: 'text', text: JSON.stringify(messageData, null, 2) }] };
  }

  private async handleGetChannelInfo(args: any) {
    const { channelId } = GetChannelInfoSchema.parse(args);
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel) {
      throw new McpError(ErrorCode.InvalidRequest, 'Channel not found');
    }
    const channelInfo = {
      id: channel.id,
      name: 'name' in channel ? channel.name : null,
      type: ChannelType[channel.type],
      guildId: 'guildId' in channel ? channel.guildId : null,
      createdAt: channel.createdAt?.toISOString() || 'Unknown',
    };
    return { content: [{ type: 'text', text: JSON.stringify(channelInfo, null, 2) }] };
  }

  private async handleGetServerInfo(args: any) {
    const { serverId } = GetServerInfoSchema.parse(args);
    const guild = await this.discordClient.guilds.fetch(serverId);
    if (!guild) {
      throw new McpError(ErrorCode.InvalidRequest, 'Server not found');
    }
    const serverInfo = {
      id: guild.id,
      name: guild.name,
      description: guild.description,
      memberCount: guild.memberCount,
      ownerId: guild.ownerId,
      createdAt: guild.createdAt.toISOString(),
      features: guild.features,
      verificationLevel: guild.verificationLevel,
    };
    return { content: [{ type: 'text', text: JSON.stringify(serverInfo, null, 2) }] };
  }

  private async handleListServers() {
    const servers = this.discordClient.guilds.cache.map(guild => ({
      id: guild.id,
      name: guild.name,
      memberCount: guild.memberCount,
      ownerId: guild.ownerId,
    }));
    return { content: [{ type: 'text', text: JSON.stringify(servers, null, 2) }] };
  }

  private async handleListChannels(args: any) {
    const serverId = z.object({ serverId: z.string() }).parse(args).serverId;
    const guild = await this.discordClient.guilds.fetch(serverId);
    if (!guild) {
      throw new McpError(ErrorCode.InvalidRequest, 'Server not found');
    }
    const channels = guild.channels.cache.map(channel => ({
      id: channel.id,
      name: channel.name,
      type: ChannelType[channel.type],
      parentId: channel.parentId,
    }));
    return { content: [{ type: 'text', text: JSON.stringify(channels, null, 2) }] };
  }

  private async handleListMembers(args: any) {
    const { serverId, limit } = ListMembersSchema.parse(args);
    const guild = await this.discordClient.guilds.fetch(serverId);
    if (!guild) {
      throw new McpError(ErrorCode.InvalidRequest, 'Server not found');
    }
    
    // Fetch members from the guild (this will get cached members or fetch new ones)
    const members = await guild.members.fetch({ limit });
    
    const memberData = members.map(member => ({
      id: member.id,
      username: member.user.username,
      displayName: member.displayName,
      discriminator: member.user.discriminator,
      avatar: member.user.displayAvatarURL(),
      joinedAt: member.joinedAt?.toISOString() || null,
      roles: member.roles.cache.map(role => ({
        id: role.id,
        name: role.name,
        color: role.hexColor,
        position: role.position,
      })),
      isBot: member.user.bot,
      nickname: member.nickname,
      premiumSince: member.premiumSince?.toISOString() || null,
    }));
    
    return { 
      content: [{ 
        type: 'text', 
        text: JSON.stringify({
          serverName: guild.name,
          memberCount: memberData.length,
          totalMembers: guild.memberCount,
          members: memberData
        }, null, 2) 
      }] 
    };
  }

  async start() {
    console.log('Starting Discord MCP HTTP Server...');
    
    try {
      const config = ConfigSchema.parse(process.env);
      console.log('Configuration loaded successfully');
      console.log('Discord token:', config.DISCORD_TOKEN ? 'Token present' : 'Token missing');
      
      const port = parseInt(config.PORT);
      console.log(`Port: ${port}`);

      // Connect to Discord
      console.log('Connecting to Discord...');
      await this.discordClient.login(config.DISCORD_TOKEN);

      // Start HTTP server
      this.app.listen(port, () => {
        console.log(`Discord MCP HTTP Server running on port ${port}`);
        console.log(`MCP endpoint: http://localhost:${port}/mcp`);
        console.log(`Health check: http://localhost:${port}/health`);
        console.log(`Server info: http://localhost:${port}/info`);
      });
    } catch (error) {
      console.error('Failed to start server:', error);
      throw error;
    }
  }
}

// Start the server
console.log('Module loaded, starting server...');
const server = new DiscordMCPHttpServer();
server.start().catch((error) => {
  console.error('Failed to start HTTP server:', error);
  process.exit(1);
});

export { DiscordMCPHttpServer };
