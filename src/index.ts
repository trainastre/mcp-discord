#!/usr/bin/env node

import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { Client, GatewayIntentBits, ChannelType, Message, Guild, type Channel } from 'discord.js';
import { z } from 'zod';

// Configuration schema
const ConfigSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'Discord token is required'),
});

// Input schemas for tools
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

class DiscordMCPServer {
  private server: Server;
  private discordClient: Client;
  private isReady = false;

  constructor() {
    this.server = new Server(
      {
        name: 'discord-mcp-server',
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

    this.setupToolHandlers();
    this.setupResourceHandlers();
    this.setupDiscordClient();
  }

  private setupDiscordClient() {
    this.discordClient.once('ready', (client) => {
      console.error(`Discord bot ready! Logged in as ${client.user.tag}`);
      this.isReady = true;
    });

    this.discordClient.on('error', (error) => {
      console.error('Discord client error:', error);
    });
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'send_message',
            description: 'Send a message to a Discord channel',
            inputSchema: {
              type: 'object',
              properties: {
                channelId: {
                  type: 'string',
                  description: 'The ID of the channel to send the message to',
                },
                content: {
                  type: 'string',
                  description: 'The content of the message to send',
                },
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
                channelId: {
                  type: 'string',
                  description: 'The ID of the channel to get messages from',
                },
                limit: {
                  type: 'number',
                  description: 'Number of messages to retrieve (1-100)',
                  minimum: 1,
                  maximum: 100,
                  default: 10,
                },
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
                channelId: {
                  type: 'string',
                  description: 'The ID of the channel to get information about',
                },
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
                serverId: {
                  type: 'string',
                  description: 'The ID of the server/guild to get information about',
                },
              },
              required: ['serverId'],
            },
          },
          {
            name: 'list_servers',
            description: 'List all Discord servers the bot is connected to',
            inputSchema: {
              type: 'object',
              properties: {},
            },
          },
          {
            name: 'list_channels',
            description: 'List all channels in a Discord server',
            inputSchema: {
              type: 'object',
              properties: {
                serverId: {
                  type: 'string',
                  description: 'The ID of the server to list channels from',
                },
              },
              required: ['serverId'],
            },
          },
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (!this.isReady) {
        throw new McpError(
          ErrorCode.InternalError,
          'Discord client is not ready. Please ensure the bot token is valid and the bot is connected.'
        );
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

          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${request.params.name}`
            );
        }
      } catch (error) {
        if (error instanceof McpError) {
          throw error;
        }
        throw new McpError(
          ErrorCode.InternalError,
          `Tool execution failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    });
  }

  private setupResourceHandlers() {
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
        throw new McpError(
          ErrorCode.InternalError,
          'Discord client is not ready'
        );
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

      throw new McpError(
        ErrorCode.InvalidRequest,
        `Unknown resource: ${request.params.uri}`
      );
    });
  }

  private async handleSendMessage(args: any) {
    const { channelId, content } = SendMessageSchema.parse(args);
    
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel || !('send' in channel)) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        'Channel not found or is not a text channel'
      );
    }

    const message = await channel.send(content);
    
    return {
      content: [
        {
          type: 'text',
          text: `Message sent successfully! Message ID: ${message.id}`,
        },
      ],
    };
  }

  private async handleGetMessages(args: any) {
    const { channelId, limit } = GetMessagesSchema.parse(args);
    
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel || !('messages' in channel)) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        'Channel not found or is not a text channel'
      );
    }

    const messages = await channel.messages.fetch({ limit });
    const messageData = messages.map(msg => ({
      id: msg.id,
      content: msg.content,
      author: {
        id: msg.author.id,
        username: msg.author.username,
        displayName: msg.author.displayName,
      },
      createdAt: msg.createdAt.toISOString(),
      editedAt: msg.editedAt?.toISOString() || null,
    }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(messageData, null, 2),
        },
      ],
    };
  }

  private async handleGetChannelInfo(args: any) {
    const { channelId } = GetChannelInfoSchema.parse(args);
    
    const channel = await this.discordClient.channels.fetch(channelId);
    if (!channel) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        'Channel not found'
      );
    }

    const channelInfo = {
      id: channel.id,
      name: 'name' in channel ? channel.name : null,
      type: ChannelType[channel.type],
      guildId: 'guildId' in channel ? channel.guildId : null,
      createdAt: channel.createdAt?.toISOString() || 'Unknown',
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(channelInfo, null, 2),
        },
      ],
    };
  }

  private async handleGetServerInfo(args: any) {
    const { serverId } = GetServerInfoSchema.parse(args);
    
    const guild = await this.discordClient.guilds.fetch(serverId);
    if (!guild) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        'Server not found'
      );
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

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(serverInfo, null, 2),
        },
      ],
    };
  }

  private async handleListServers() {
    const servers = this.discordClient.guilds.cache.map(guild => ({
      id: guild.id,
      name: guild.name,
      memberCount: guild.memberCount,
      ownerId: guild.ownerId,
    }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(servers, null, 2),
        },
      ],
    };
  }

  private async handleListChannels(args: any) {
    const serverId = z.object({ serverId: z.string() }).parse(args).serverId;
    
    const guild = await this.discordClient.guilds.fetch(serverId);
    if (!guild) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        'Server not found'
      );
    }

    const channels = guild.channels.cache.map(channel => ({
      id: channel.id,
      name: channel.name,
      type: ChannelType[channel.type],
      parentId: channel.parentId,
    }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(channels, null, 2),
        },
      ],
    };
  }

  async start() {
    // Validate configuration
    const config = ConfigSchema.parse(process.env);

    // Connect to Discord
    await this.discordClient.login(config.DISCORD_TOKEN);

    // Start MCP server
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    
    console.error('Discord MCP Server started successfully');
  }
}

// Start the server
if (import.meta.url === `file://${process.argv[1]}`) {
  const server = new DiscordMCPServer();
  server.start().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
  });
}
