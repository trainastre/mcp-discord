# Discord MCP Server Usage Examples

This document provides practical examples of how to use the Discord MCP Server with various MCP clients.

## Setup Instructions

### 1. Discord Bot Setup

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Create a new application
3. Go to "Bot" section and create a bot
4. Copy the bot token
5. Under "Privileged Gateway Intents", enable:
   - Message Content Intent
   - Server Members Intent (if needed)

### 2. Bot Permissions

When inviting your bot to a server, ensure it has these permissions:
- View Channels
- Send Messages  
- Read Message History
- Use Slash Commands (optional)

### 3. Environment Configuration

Create a `.env` file:
```env
DISCORD_TOKEN=your_bot_token_here
```

## Example MCP Client Configurations

### Google ADK Web Application (SSE Configuration)

For Google ADK web applications that use Server-Sent Events (SSE):

```javascript
// Google ADK MCP Configuration
const mcpConfig = {
  name: "discord-mcp-server",
  transport: {
    type: "sse",
    url: "http://localhost:3000/sse"
  },
  capabilities: ["tools", "resources"]
};

// SSE Connection Parameters
const sseParams = {
  url: "http://localhost:3000/sse",
  method: "GET",
  headers: {
    "Accept": "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive"
  },
  withCredentials: false
};

// Initialize MCP client with SSE transport
const mcpClient = new MCPClient(mcpConfig);
await mcpClient.connect();
```

### SSE Endpoint Details

- **URL**: `http://localhost:3000/sse`
- **Method**: `GET`
- **Content-Type**: `text/event-stream`
- **CORS**: Enabled for all origins
- **Transport**: Server-Sent Events (SSE)
- **Protocol**: Model Context Protocol over SSE

### HTTP Server Configuration

To use the HTTP/SSE version instead of stdio:

1. **Start the HTTP server**:
   ```bash
   npm run start:http
   ```

2. **Environment variables**:
   ```env
   DISCORD_TOKEN=your_bot_token_here
   PORT=3000
   ```

3. **Available endpoints**:
   - `/sse` - MCP Server-Sent Events endpoint
   - `/health` - Health check endpoint  
   - `/info` - Server information endpoint

### Claude Desktop Configuration

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "discord": {
      "command": "node",
      "args": ["C:/path/to/mcp-discord/dist/index.js"],
      "env": {
        "DISCORD_TOKEN": "your_bot_token_here"
      }
    }
  }
}
```

### Continue.dev Configuration

Add to your Continue configuration:

```json
{
  "mcpServers": [
    {
      "name": "discord",
      "transport": {
        "type": "stdio",
        "command": "node",
        "args": ["./dist/index.js"]
      }
    }
  ]
}
```

## Testing SSE Connection

### 1. Start the HTTP Server

```bash
# Set your environment variables
export DISCORD_TOKEN=your_bot_token_here
export PORT=3000

# Build and start the HTTP server
npm run build
npm run start:http
```

### 2. Test SSE Endpoint

You can test the SSE endpoint using curl:

```bash
# Test SSE connection
curl -N -H "Accept: text/event-stream" http://localhost:3000/sse

# Check server health
curl http://localhost:3000/health

# Get server info
curl http://localhost:3000/info
```

### 3. Web Browser Test

Open your browser and navigate to:
- Health check: `http://localhost:3000/health`
- Server info: `http://localhost:3000/info`
- SSE endpoint: `http://localhost:3000/sse` (will show event stream)

### 1. Sending Messages

```javascript
// Send a welcome message
await mcp.callTool("send_message", {
  channelId: "1234567890123456789",
  content: "Hello! I'm now connected via MCP!"
});

// Send a formatted message
await mcp.callTool("send_message", {
  channelId: "1234567890123456789", 
  content: "**Bot Status**: ✅ Online\n`Server Time`: " + new Date().toISOString()
});
```

### 2. Reading Messages

```javascript
// Get recent messages from a channel
const messages = await mcp.callTool("get_messages", {
  channelId: "1234567890123456789",
  limit: 10
});

// Get messages for moderation review
const recentMessages = await mcp.callTool("get_messages", {
  channelId: "1234567890123456789",
  limit: 50
});
```

### 3. Server Management

```javascript
// List all servers the bot is in
const servers = await mcp.callTool("list_servers", {});

// Get detailed server information
const serverInfo = await mcp.callTool("get_server_info", {
  serverId: "1234567890123456789"
});

// List all channels in a server
const channels = await mcp.callTool("list_channels", {
  serverId: "1234567890123456789"
});
```

### 4. Channel Information

```javascript
// Get channel details
const channelInfo = await mcp.callTool("get_channel_info", {
  channelId: "1234567890123456789"
});
```

## Common Use Cases

### 1. Community Moderation Bot

```javascript
// Monitor recent messages for inappropriate content
async function moderateChannel(channelId) {
  const messages = await mcp.callTool("get_messages", {
    channelId: channelId,
    limit: 20
  });
  
  // Analyze messages for inappropriate content
  const flaggedMessages = messages.filter(msg => 
    containsInappropriateContent(msg.content)
  );
  
  if (flaggedMessages.length > 0) {
    await mcp.callTool("send_message", {
      channelId: modLogChannelId,
      content: `⚠️ Flagged ${flaggedMessages.length} messages in <#${channelId}>`
    });
  }
}
```

### 2. Server Statistics Bot

```javascript
// Generate server activity report
async function generateServerReport(serverId) {
  const serverInfo = await mcp.callTool("get_server_info", {
    serverId: serverId
  });
  
  const channels = await mcp.callTool("list_channels", {
    serverId: serverId
  });
  
  const textChannels = channels.filter(ch => ch.type === "GUILD_TEXT");
  
  const report = `
**${serverInfo.name} Server Report**
👥 Members: ${serverInfo.memberCount}
💬 Text Channels: ${textChannels.length}
📅 Created: ${new Date(serverInfo.createdAt).toLocaleDateString()}
  `;
  
  return report;
}
```

### 3. Channel Archival

```javascript
// Archive channel messages
async function archiveChannel(channelId) {
  let allMessages = [];
  let lastMessageId = null;
  
  // Get all messages (Discord API limits to 100 per request)
  while (true) {
    const messages = await mcp.callTool("get_messages", {
      channelId: channelId,
      limit: 100,
      before: lastMessageId // If your implementation supports this
    });
    
    if (messages.length === 0) break;
    
    allMessages = allMessages.concat(messages);
    lastMessageId = messages[messages.length - 1].id;
  }
  
  // Save to file or database
  return allMessages;
}
```

### 4. Welcome Bot

```javascript
// Set up welcome messages for new members
async function setupWelcomeBot(welcomeChannelId) {
  const welcomeMessage = `
🎉 **Welcome to our Discord server!**

Please take a moment to:
• Read our rules in <#rules-channel-id>
• Introduce yourself in <#introductions-channel-id>  
• Explore our various channels

Feel free to ask questions - our community is here to help!
  `;
  
  await mcp.callTool("send_message", {
    channelId: welcomeChannelId,
    content: welcomeMessage
  });
}
```

## Error Handling

Always implement proper error handling:

```javascript
try {
  const result = await mcp.callTool("send_message", {
    channelId: channelId,
    content: message
  });
  console.log("Message sent successfully:", result);
} catch (error) {
  if (error.code === "MISSING_PERMISSIONS") {
    console.error("Bot lacks permissions for this channel");
  } else if (error.code === "CHANNEL_NOT_FOUND") {
    console.error("Channel does not exist or bot cannot access it");
  } else {
    console.error("Unexpected error:", error);
  }
}
```

## Best Practices

1. **Rate Limiting**: Be mindful of Discord's rate limits
2. **Permissions**: Always check bot permissions before attempting operations
3. **Error Handling**: Implement comprehensive error handling
4. **Logging**: Log important operations for debugging
5. **Security**: Never expose your bot token in client-side code

## Debugging Tips

1. **Check Bot Status**: Ensure your bot appears online in Discord
2. **Verify Permissions**: Check bot role permissions in server settings
3. **Channel Access**: Verify the bot can see and access target channels
4. **Token Validity**: Ensure your bot token is correct and not expired
5. **Console Logs**: Check the MCP server logs for detailed error messages

## Getting Help

If you encounter issues:

1. Check the console output for error messages
2. Verify your Discord bot setup and permissions
3. Test with a simple operation like `list_servers` first
4. Check the GitHub repository for known issues and solutions
