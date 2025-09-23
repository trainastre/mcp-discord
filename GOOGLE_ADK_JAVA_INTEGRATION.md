# Google ADK Java Integration Guide

Ce guide montre comment intégrer le serveur Discord MCP avec Google ADK (Application Development Kit) en Java en utilisant le template officiel.

## Template de Départ

Utilisez le template officiel Google ADK :
```bash
git clone https://github.com/glaforge/adk-java-maven-template.git discord-mcp-agent
cd discord-mcp-agent
```

## Structure du Projet

```
discord-mcp-agent/
├── pom.xml
└── src/main/java/com/example/agent/
    └── DiscordMCPAgent.java
```

## Agent Discord avec MCP

Remplacez le contenu de `HelloWeatherAgent.java` par :

```java
// DiscordMCPAgent.java
package com.example.agent;

import com.google.adk.agents.BaseAgent;
import com.google.adk.agents.LlmAgent;
import com.google.adk.agents.RunConfig;
import com.google.adk.events.Event;
import com.google.adk.runner.InMemoryRunner;
import com.google.adk.sessions.Session;
import com.google.adk.tools.Annotations.Schema;
import com.google.adk.tools.FunctionTool;
import com.google.genai.types.Content;
import com.google.genai.types.Part;
import io.reactivex.rxjava3.core.Flowable;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.Scanner;

import static java.nio.charset.StandardCharsets.UTF_8;

public class DiscordMCPAgent {
    
    private static final String SSE_ENDPOINT_URL = "http://localhost:3000/sse";
    private static final HttpClient httpClient = HttpClient.newHttpClient();
    
    public static BaseAgent ROOT_AGENT = initAgent();

    private static BaseAgent initAgent() {
        return LlmAgent.builder()
            .name("discord-mcp-agent")
            .description("Discord Agent with MCP Integration")
            .instruction("""
                Vous êtes un assistant Discord intelligent qui peut :
                - Envoyer des messages dans les channels Discord
                - Lire les messages récents
                - Lister les serveurs et channels
                
                Utilisez toujours les fonctions Discord disponibles pour interagir avec Discord.
                """)
            .model("gemini-2.0-flash")
            .tools(
                FunctionTool.create(DiscordMCPAgent.class, "sendMessage"),
                FunctionTool.create(DiscordMCPAgent.class, "getMessages"),
                FunctionTool.create(DiscordMCPAgent.class, "listServers"),
                FunctionTool.create(DiscordMCPAgent.class, "listChannels")
            )
            .build();
    }

    @Schema(description = "Envoyer un message dans un channel Discord")
    public static String sendMessage(
        @Schema(name = "channelId", description = "ID du channel Discord") String channelId,
        @Schema(name = "content", description = "Contenu du message à envoyer") String content) {
        
        try {
            String jsonPayload = String.format("""
                {
                  "jsonrpc": "2.0",
                  "method": "tools/call",
                  "params": {
                    "name": "send_message",
                    "arguments": {
                      "channelId": "%s",
                      "content": "%s"
                    }
                  },
                  "id": "1"
                }
                """, channelId, content.replace("\"", "\\\""));
            
            return callMCP(jsonPayload);
        } catch (Exception e) {
            return "Erreur lors de l'envoi du message: " + e.getMessage();
        }
    }

    @Schema(description = "Récupérer les messages récents d'un channel Discord")
    public static String getMessages(
        @Schema(name = "channelId", description = "ID du channel Discord") String channelId,
        @Schema(name = "limit", description = "Nombre de messages à récupérer (max 10)") int limit) {
        
        try {
            String jsonPayload = String.format("""
                {
                  "jsonrpc": "2.0",
                  "method": "tools/call",
                  "params": {
                    "name": "get_messages",
                    "arguments": {
                      "channelId": "%s",
                      "limit": %d
                    }
                  },
                  "id": "2"
                }
                """, channelId, Math.min(limit, 10));
            
            return callMCP(jsonPayload);
        } catch (Exception e) {
            return "Erreur lors de la récupération des messages: " + e.getMessage();
        }
    }

    @Schema(description = "Lister tous les serveurs Discord disponibles")
    public static String listServers() {
        try {
            String jsonPayload = """
                {
                  "jsonrpc": "2.0",
                  "method": "tools/call",
                  "params": {
                    "name": "list_servers",
                    "arguments": {}
                  },
                  "id": "3"
                }
                """;
            
            return callMCP(jsonPayload);
        } catch (Exception e) {
            return "Erreur lors de la récupération des serveurs: " + e.getMessage();
        }
    }

    @Schema(description = "Lister les channels d'un serveur Discord")
    public static String listChannels(
        @Schema(name = "serverId", description = "ID du serveur Discord") String serverId) {
        
        try {
            String jsonPayload = String.format("""
                {
                  "jsonrpc": "2.0",
                  "method": "tools/call",
                  "params": {
                    "name": "list_channels",
                    "arguments": {
                      "serverId": "%s"
                    }
                  },
                  "id": "4"
                }
                """, serverId);
            
            return callMCP(jsonPayload);
        } catch (Exception e) {
            return "Erreur lors de la récupération des channels: " + e.getMessage();
        }
    }

    private static String callMCP(String jsonPayload) throws IOException, InterruptedException {
        // Send POST request to the SSE endpoint (unified endpoint handles both GET and POST)
        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create(SSE_ENDPOINT_URL))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(jsonPayload))
            .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        
        if (response.statusCode() != 200) {
            throw new IOException("MCP Server error: " + response.statusCode() + " - " + response.body());
        }
        
        return response.body();
    }

    public static void main(String[] args) {
        System.out.println("🤖 Démarrage de l'agent Discord MCP...");
        System.out.println("💡 Assurez-vous que votre serveur MCP Discord tourne sur http://localhost:3000");
        System.out.println("💡 SSE endpoint: " + SSE_ENDPOINT_URL);
        System.out.println();
        
        RunConfig runConfig = RunConfig.builder().build();
        InMemoryRunner runner = new InMemoryRunner(ROOT_AGENT);

        Session session = runner
            .sessionService()
            .createSession(runner.appName(), "user1234")
            .blockingGet();

        try (Scanner scanner = new Scanner(System.in, UTF_8)) {
            while (true) {
                System.out.print("\nVous > ");
                String userInput = scanner.nextLine();
                if ("quit".equalsIgnoreCase(userInput)) {
                    break;
                }

                Content userMsg = Content.fromParts(Part.fromText(userInput));
                Flowable<Event> events = runner.runAsync(session.userId(), session.id(), userMsg, runConfig);

                System.out.print("\nAgent > ");
                events.blockingForEach(event -> {
                    if (event.finalResponse()) {
                        System.out.println(event.stringifyContent());
                    }
                });
            }
        }
        
        System.out.println("\n👋 Au revoir !");
    }
}
```

## How It Works

The Discord MCP server uses the **standard SSE transport pattern** compatible with the MCP specification:

1. **GET /sse** - Client establishes Server-Sent Events connection
2. **Server sends endpoint event** - Server tells client where to POST messages (e.g., `/messages?sessionId=abc123`)
3. **POST /messages?sessionId=abc123** - Client sends MCP JSON-RPC messages to the specified endpoint

This architecture follows the MCP SSE transport specification and is compatible with the Java MCP SDK's `HttpClientSseClientTransport`.

### Connection Flow

1. Java client sends `GET /sse` with `Accept: text/event-stream` header
2. Server establishes SSE connection and sends endpoint event with session ID
3. Java client extracts the message endpoint URL from the endpoint event
4. Java client sends `POST /messages?sessionId=<id>` with MCP initialize message
5. Server routes message to correct transport based on session ID
6. Subsequent tool calls are sent via `POST /messages?sessionId=<id>`

### Testing the Server

You can test the endpoints manually:

```bash
# Test SSE connection (PowerShell) - should return SSE stream with endpoint event
$response = Invoke-WebRequest -Uri "http://localhost:3000/sse" -Headers @{"Accept"="text/event-stream"} -UseBasicParsing
$response.Content

# Test MCP message posting (extract sessionId from endpoint event first)
$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{"tools":{}},"clientInfo":{"name":"Test Client","version":"1.0.0"}}}'
Invoke-RestMethod -Uri "http://localhost:3000/messages?sessionId=<session-id-from-endpoint-event>" -Method POST -ContentType "application/json" -Body $body
```

## Configuration

### Variables d'environnement

**Pour Google ADK (requis) :**
```bash
# API Gemini
export GOOGLE_API_KEY="votre-cle-api-google"
export GOOGLE_GENAI_USE_VERTEXAI=FALSE
```

> 💡 Obtenez votre clé API sur [Google AI Studio](https://aistudio.google.com/apikey)

**Pour le serveur Discord MCP (requis) :**

Créez un fichier `.env` dans le dossier `mcp-discord` :
```bash
# .env
DISCORD_TOKEN=votre_token_discord_bot
```

> 💡 Créez un bot Discord sur [Discord Developer Portal](https://discord.com/developers/applications) et copiez le token

## Utilisation

### 1. Configuration Discord

```bash
# Dans le dossier mcp-discord
cp .env.example .env
# Éditez .env et ajoutez votre token Discord
```

### 2. Démarrer le serveur MCP Discord (SSE)

```bash
# Dans le dossier mcp-discord
npm run build
npm run start:http
```

> 💡 Le serveur SSE sera disponible sur `http://localhost:3000/sse`

Ou en mode développement avec rebuild automatique :
```bash
npm run dev:http
```

### 3. Compiler et lancer l'agent

```bash
# Dans le dossier discord-mcp-agent
mvn compile exec:java -Dexec.mainClass="com.example.agent.DiscordMCPAgent"
```

### 4. Interface Dev UI (optionnel)

```bash
mvn compile exec:java -Dexec.mainClass="com.google.adk.web.AdkWebServer" -Dexec.classpathScope="compile"
```

Puis ouvrez `http://localhost:8080/` dans votre navigateur.

## Exemples d'utilisation

```
Vous > Envoie "Bonjour tout le monde!" dans le channel 123456789

Agent > J'ai envoyé le message "Bonjour tout le monde!" dans le channel Discord.

Vous > Quels sont les serveurs disponibles ?

Agent > Voici les serveurs Discord disponibles : ...

Vous > Montre-moi les 5 derniers messages du channel 987654321

Agent > Voici les 5 derniers messages du channel : ...
```

## Avantages de cette approche

✅ **Simple** - Utilise le template officiel ADK
✅ **Intégré** - Gemini comprend automatiquement les fonctions Discord  
✅ **Conversationnel** - Interface chat naturelle avec l'IA
✅ **Extensible** - Facile d'ajouter de nouvelles fonctions MCP
✅ **Prod-ready** - Basé sur le framework Google ADK officiel

Cette approche utilise le vrai template ADK avec les vraies classes et patterns Google recommandés !
