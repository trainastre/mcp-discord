# Google ADK Web Application Integration Guide

This guide shows you how to integrate the Discord MCP Server with Google ADK (Application Development Kit) web applications using Server-Sent Events (SSE).

## SSE Parameters for Google ADK

### Connection Configuration

```javascript
const sseConfig = {
  // Required SSE Parameters
  url: "http://localhost:3000/sse",
  method: "GET",
  headers: {
    "Accept": "text/event-stream",
    "Cache-Control": "no-cache", 
    "Connection": "keep-alive",
    "Content-Type": "text/plain"
  },
  
  // CORS Settings
  mode: "cors",
  credentials: "omit",
  
  // Timeout Settings
  timeout: 30000,
  
  // Retry Settings
  retryInterval: 5000,
  maxRetries: 3
};
```

### MCP Client Initialization

```javascript
// Google ADK MCP Client Setup
import { MCPClient } from '@google/adk-mcp-client';

const mcpClient = new MCPClient({
  transport: {
    type: "sse",
    url: "http://localhost:3000/sse",
    options: sseConfig
  },
  serverInfo: {
    name: "discord-mcp-server",
    version: "1.0.0"
  }
});

// Connect to the MCP server
await mcpClient.connect();

// Verify connection
const serverCapabilities = await mcpClient.getServerCapabilities();
console.log("Server capabilities:", serverCapabilities);
```

## Complete Integration Example

### 1. HTML Structure

```html
<!DOCTYPE html>
<html>
<head>
    <title>Discord MCP Integration</title>
    <script type="module">
        // Your integration code here
    </script>
</head>
<body>
    <div id="app">
        <h1>Discord MCP Web Client</h1>
        <div id="status">Connecting...</div>
        <div id="tools"></div>
        <div id="output"></div>
    </div>
</body>
</html>
```

### 2. JavaScript Integration

```javascript
class DiscordMCPWebClient {
    constructor() {
        this.baseUrl = 'http://localhost:3000';
        this.sseUrl = `${this.baseUrl}/sse`;
        this.eventSource = null;
        this.connected = false;
    }

    async connect() {
        try {
            // Test server availability
            const healthCheck = await fetch(`${this.baseUrl}/health`);
            const health = await healthCheck.json();
            
            if (health.status !== 'ok') {
                throw new Error('Server not ready');
            }

            // Initialize SSE connection
            this.eventSource = new EventSource(this.sseUrl);
            
            this.eventSource.onopen = () => {
                console.log('SSE connection opened');
                this.connected = true;
                this.updateStatus('Connected');
            };

            this.eventSource.onmessage = (event) => {
                console.log('Received:', event.data);
                this.handleMessage(JSON.parse(event.data));
            };

            this.eventSource.onerror = (error) => {
                console.error('SSE error:', error);
                this.connected = false;
                this.updateStatus('Connection error');
            };

        } catch (error) {
            console.error('Connection failed:', error);
            this.updateStatus('Failed to connect');
        }
    }

    async sendToolCall(toolName, args) {
        if (!this.connected) {
            throw new Error('Not connected to MCP server');
        }

        const request = {
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'tools/call',
            params: {
                name: toolName,
                arguments: args
            }
        };

        // Send via POST (since SSE is unidirectional)
        const response = await fetch(`${this.baseUrl}/mcp`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(request)
        });

        return await response.json();
    }

    handleMessage(message) {
        // Handle MCP protocol messages
        if (message.method === 'notifications/tools/list_changed') {
            this.refreshTools();
        }
        // Handle other protocol messages...
    }

    updateStatus(status) {
        document.getElementById('status').textContent = status;
    }

    async refreshTools() {
        try {
            const tools = await this.sendToolCall('list_tools', {});
            this.displayTools(tools);
        } catch (error) {
            console.error('Failed to get tools:', error);
        }
    }

    displayTools(tools) {
        const toolsDiv = document.getElementById('tools');
        toolsDiv.innerHTML = tools.map(tool => 
            `<button onclick="useTool('${tool.name}')">${tool.name}</button>`
        ).join('');
    }
}

// Initialize the client
const client = new DiscordMCPWebClient();

// Auto-connect when page loads
window.addEventListener('load', () => {
    client.connect();
});

// Tool usage examples
async function useTool(toolName) {
    try {
        let result;
        
        switch (toolName) {
            case 'list_servers':
                result = await client.sendToolCall('list_servers', {});
                break;
                
            case 'send_message':
                const channelId = prompt('Enter channel ID:');
                const content = prompt('Enter message:');
                result = await client.sendToolCall('send_message', {
                    channelId,
                    content
                });
                break;
                
            default:
                console.log('Unknown tool:', toolName);
                return;
        }
        
        document.getElementById('output').innerHTML = 
            `<pre>${JSON.stringify(result, null, 2)}</pre>`;
            
    } catch (error) {
        console.error('Tool execution failed:', error);
        document.getElementById('output').innerHTML = 
            `<div style="color: red;">Error: ${error.message}</div>`;
    }
}
```

## Server Configuration

### Environment Variables

```bash
# Required
DISCORD_TOKEN=your_discord_bot_token

# Optional
PORT=3000
NODE_ENV=development
```

### Starting the SSE Server

```bash
# Build the project
npm run build

# Start HTTP/SSE server
npm run start:http

# Or for development with auto-reload
npm run dev:http
```

## CORS Configuration

The server is configured with permissive CORS for development:

```javascript
// Current CORS settings
{
  origin: '*',
  credentials: true,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept']
}
```

**For production**, update the CORS configuration:

```javascript
// Production CORS settings
{
  origin: ['https://your-domain.com'],
  credentials: false,
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type', 'Accept']
}
```

## Testing Your Integration

### 1. Quick SSE Test

```bash
# Test SSE endpoint directly
curl -N -H "Accept: text/event-stream" http://localhost:3000/sse
```

### 2. Health Check

```bash
curl http://localhost:3000/health
```

Expected response:
```json
{
  "status": "ok",
  "discord": "connected",
  "timestamp": "2025-09-22T10:30:00.000Z"
}
```

### 3. Server Info

```bash
curl http://localhost:3000/info
```

Expected response:
```json
{
  "name": "Discord MCP Server (HTTP)",
  "version": "1.0.0",
  "description": "MCP server for Discord API integration with HTTP/SSE transport",
  "endpoints": {
    "sse": "/sse",
    "health": "/health",
    "info": "/info"
  },
  "transport": "sse",
  "ready": true
}
```

## Troubleshooting

### Common Issues

1. **CORS Errors**
   - Ensure the server is running with CORS enabled
   - Check that your domain is allowed in CORS settings

2. **SSE Connection Fails**
   - Verify the server is running on the correct port
   - Check firewall/network settings
   - Ensure the `/sse` endpoint is accessible

3. **Discord Bot Not Ready**
   - Check your Discord bot token
   - Verify bot permissions in Discord servers
   - Check the health endpoint for Discord connection status

### Debug Mode

Enable debug logging by setting:

```bash
DEBUG=mcp:* npm run start:http
```

This will provide detailed logs of MCP protocol messages and Discord API calls.
