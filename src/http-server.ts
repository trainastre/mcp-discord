#!/usr/bin/env node

import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { Client, GatewayIntentBits, ChannelType } from 'discord.js';
import { z } from 'zod';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// Configuration schema
const ConfigSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'Discord token is required'),
  PORT: z.string().default('3000'),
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

class DiscordMCPHttpServer {
  private app: express.Application;
  private server: Server;
  private discordClient: Client;
  private isReady = false;
  private activeTransports = new Map<string, {transport: SSEServerTransport, sessionId: string}>();

  constructor() {
    this.app = express();
    this.setupExpress();
    
    this.server = new Server(
      {
        name: 'discord-mcp-server-http',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
          resources: {},
        },
      }
    );

    this.discordClient = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
      ],
    });

    this.setupDiscordClient();
    this.setupMCPHandlers();
  }

  private setupExpress() {
    this.app.use(cors({
      origin: '*', // Configure this properly for production
      credentials: true,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Accept']
    }));
    
    this.app.use(express.json());
    
    // Root endpoint that handles SSE connections
    this.app.get('/', (req: Request, res: Response) => {
      console.log('Root endpoint accessed');
      if (req.headers.accept?.includes('text/event-stream')) {
        console.log('SSE connection requested at root');
        const transport = new SSEServerTransport('/', res);
        this.server.connect(transport);
      } else {
        res.json({
          name: 'Discord MCP Server',
          version: '1.0.0',
          transport: 'sse',
          endpoints: {
            sse: '/sse',
            messages: '/messages',
            health: '/health',
            info: '/info'
          },
          message: 'Use SSE endpoint at /sse for MCP communication, messages sent to /messages'
        });
      }
    });
    
    // Health check endpoint
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({ 
        status: 'ok', 
        discord: this.isReady ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString()
      });
    });

    // MCP HTTP endpoint (for HTTP POST requests)
    this.app.post('/mcp', (req: Request, res: Response) => {
      console.log('MCP HTTP request received:', req.body);
      res.status(501).json({
        error: 'HTTP transport not implemented',
        message: 'Please use SSE endpoint at /sse for MCP communication'
      });
    });

    // SSE endpoint for establishing event stream (GET only)
    this.app.get('/sse', (req: Request, res: Response) => {
      console.log('GET request to /sse endpoint - establishing SSE connection');
      console.log('Headers:', req.headers);
      
      if (req.headers.accept?.includes('text/event-stream')) {
        // Generate a unique session ID for this connection
        const sessionId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        console.log(`Creating SSE transport for session: ${sessionId}`);
        
        // The SSE transport tells the client to POST to '/messages?sessionId=<id>'
        const transport = new SSEServerTransport('/messages', res);
        this.activeTransports.set(sessionId, { transport, sessionId: transport.sessionId });
        
        // Clean up when connection closes
        res.on('close', () => {
          console.log(`SSE connection closed for session: ${transport.sessionId}`);
          this.activeTransports.delete(transport.sessionId);
        });
        
        // Connect the MCP server to this transport
        // This should handle all MCP protocol messages through the SSE stream
        this.server.connect(transport);
        
        console.log(`MCP server connected to SSE transport for session: ${transport.sessionId}`);
      } else {
        res.json({
          name: 'Discord MCP Server - SSE Endpoint',
          version: '1.0.0',
          transport: 'sse',
          message: 'This is the SSE endpoint for MCP communication. Use Accept: text/event-stream header to establish SSE connection.',
          messageEndpoint: '/messages',
          activeSessions: this.activeTransports.size
        });
      }
    });

    
    // Messages endpoint for POST requests (SSE transport pattern)
    this.app.post('/messages', async (req: Request, res: Response) => {
      console.log('POST request to /messages endpoint - SSE transport pattern');
      console.log('Headers:', req.headers);
      console.log('Body:', req.body);
      console.log('Query:', req.query);
      
      // Extract session ID from URL query parameter (added by SSE transport)
      const sessionId = req.query.sessionId as string | undefined;
      
      if (!sessionId) {
        console.error('No session ID provided in request URL');
        res.status(400).json({
          jsonrpc: '2.0',
          error: {
            code: -32600,
            message: 'Missing sessionId parameter in URL'
          },
          id: null
        });
        return;
      }
      
      // Find the transport by session ID
      const transportData = Array.from(this.activeTransports.values())
        .find(data => data.sessionId === sessionId);
      
      if (!transportData) {
        console.error(`No active transport found for session ID: ${sessionId}`);
        res.status(404).json({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Session not found or expired'
          },
          id: null
        });
        return;
      }
      
      try {
        // Use the SSE transport's handlePostMessage method
        console.log(`Processing message through SSE transport for session: ${sessionId}`);
        await transportData.transport.handlePostMessage(req, res, req.body);
      } catch (error) {
        console.error('Error handling SSE transport message:', error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: '2.0',
            error: {
              code: -32603,
              message: 'Internal server error'
            },
            id: null
          });
        }
      }
    });

    // Get server info endpoint for web clients
    this.app.get('/info', (req: Request, res: Response) => {
      res.json({
        name: 'Discord MCP Server (HTTP)',
        version: '1.0.0',
        description: 'MCP server for Discord API integration with HTTP/SSE transport',
        endpoints: {
          sse: '/sse',
          health: '/health',
          info: '/info'
        },
        transport: 'sse',
        ready: this.isReady
      });
    });
  }

  // Common MCP message handler for both /sse and /messages endpoints
  private async handleMCPMessage(req: Request, res: Response) {
    console.log('Headers:', req.headers);
    console.log('Body:', req.body);
    console.log(`Active transports: ${this.activeTransports.size}`);
    
    // For now, try to use the most recent transport
    // In a proper implementation, we'd need session management
    const transports = Array.from(this.activeTransports.values());
    if (transports.length > 0) {
      const transportData = transports[transports.length - 1]; // Use most recent
      if (transportData) {
        const { transport, sessionId } = transportData;
        console.log(`Found active transport for session: ${sessionId}, processing MCP message`);
      
        // Process the MCP message properly
        try {
          const mcpMessage = req.body;
          console.log(`Processing MCP message: ${mcpMessage.method} (id: ${mcpMessage.id})`);
          
          // For initialize request, return proper MCP response
          if (mcpMessage.method === 'initialize') {
            const initializeResponse = {
              jsonrpc: '2.0',
              id: mcpMessage.id,
              result: {
                protocolVersion: '2024-11-05',
                capabilities: {
                  tools: {},
                  resources: {},
                },
                serverInfo: {
                  name: 'discord-mcp-server-http',
                  version: '1.0.0'
                }
              }
            };
            console.log('Sending initialize response:', initializeResponse);
            res.status(200).json(initializeResponse);
          } else if (mcpMessage.method === 'tools/list') {
            // Return the list of Discord tools
            const toolsListResponse = {
              jsonrpc: '2.0',
              id: mcpMessage.id,
              result: {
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
                ]
              }
            };
            console.log('Sending tools/list response with', toolsListResponse.result.tools.length, 'tools');
            res.status(200).json(toolsListResponse);
          } else if (mcpMessage.method === 'tools/call') {
            // Handle tool calls by routing to our Discord handlers
            console.log('Processing tool call:', mcpMessage.params?.name);
            try {
              let result;
              switch (mcpMessage.params?.name) {
                case 'send_message':
                  result = await this.handleSendMessage(mcpMessage.params.arguments);
                  break;
                case 'get_messages':
                  result = await this.handleGetMessages(mcpMessage.params.arguments);
                  break;
                case 'get_channel_info':
                  result = await this.handleGetChannelInfo(mcpMessage.params.arguments);
                  break;
                case 'get_server_info':
                  result = await this.handleGetServerInfo(mcpMessage.params.arguments);
                  break;
                case 'list_servers':
                  result = await this.handleListServers();
                  break;
                case 'list_channels':
                  result = await this.handleListChannels(mcpMessage.params.arguments);
                  break;
                case 'list_members':
                  result = await this.handleListMembers(mcpMessage.params.arguments);
                  break;
                default:
                  throw new Error(`Unknown tool: ${mcpMessage.params?.name}`);
              }
              
              const toolCallResponse = {
                jsonrpc: '2.0',
                id: mcpMessage.id,
                result
              };
              console.log('Sending tool call response for:', mcpMessage.params?.name);
              res.status(200).json(toolCallResponse);
            } catch (error) {
              console.error('Tool call error:', error);
              res.status(200).json({
                jsonrpc: '2.0',
                id: mcpMessage.id,
                error: {
                  code: -32603,
                  message: 'Tool execution failed',
                  data: { details: String(error) }
                }
              });
            }
          } else {
            // For other methods, we'd need to route them to the MCP server
            // This is a placeholder - in practice we'd need to properly integrate with the transport
            res.status(200).json({
              jsonrpc: '2.0',
              id: mcpMessage.id,
              error: {
                code: -32601,
                message: 'Method not implemented in HTTP mode',
                data: { method: mcpMessage.method }
              }
            });
          }
        } catch (error) {
          console.error('Error processing MCP message:', error);
          res.status(500).json({
            jsonrpc: '2.0',
            id: req.body?.id || null,
            error: {
              code: -32603,
              message: 'Internal error',
              data: { details: String(error) }
            }
          });
        }
      }
    } else {
      console.log('No active SSE transport found');
      res.status(503).json({
        error: 'No active SSE connection',
        message: 'Establish SSE connection with GET /sse first',
        activeSessions: this.activeTransports.size
      });
    }
  }

  private setupDiscordClient() {
    this.discordClient.once('ready', (client) => {
      console.log(`Discord bot ready! Logged in as ${client.user.tag}`);
      this.isReady = true;
    });

    this.discordClient.on('error', (error) => {
      console.error('Discord client error:', error);
    });
  }

  private setupMCPHandlers() {
    // Copy the same handlers from index.ts
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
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

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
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

    this.server.setRequestHandler(ListResourcesRequestSchema, async () => {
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

    this.server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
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
        console.log(`SSE endpoint: http://localhost:${port}/sse`);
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
