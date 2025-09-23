# Copilot Instructions for MCP Discord Server

<!-- Use this file to provide workspace-specific custom instructions to Copilot. For more details, visit https://code.visualstudio.com/docs/copilot/copilot-customization#_use-a-githubcopilotinstructionsmd-file -->

This is a Model Context Protocol (MCP) server project for Discord API integration. This server allows AI agents to interact with Discord servers, channels, messages, and users through the Discord API.

## Project Context

- **Project Type**: MCP Server in TypeScript
- **Primary Purpose**: Enable AI agents to interact with Discord through the Discord API
- **Key Technologies**: 
  - `@modelcontextprotocol/sdk` - MCP SDK for building servers
  - `discord.js` - Discord API wrapper
  - `zod` - Schema validation
  - TypeScript for type safety

## Key Guidelines

1. **MCP Server Development**: Follow MCP protocol standards and use the SDK properly
2. **Discord API**: Use discord.js v14 patterns and best practices
3. **Type Safety**: Leverage TypeScript and Zod for robust type checking
4. **Error Handling**: Implement comprehensive error handling for Discord API calls
5. **Security**: Handle Discord bot tokens securely and validate all inputs

## Resources

- MCP Documentation: You can find more info and examples at https://modelcontextprotocol.io/llms-full.txt
- SDK Reference: https://github.com/modelcontextprotocol/create-python-server
- Discord.js Guide: https://discordjs.guide/

## Architecture

The server should expose tools and resources for:
- Server management (list servers, get server info)
- Channel operations (list channels, send messages, get messages)
- User interactions (get user info, manage roles)
- Message handling (read, send, edit, delete messages)
- Bot management (status, presence, etc.)
