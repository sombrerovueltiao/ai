import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { z } from "zod";
import { handleAccessRequest } from "./access-handler";
import type { Props } from "./workers-oauth-utils";

const ALLOWED_EMAILS = new Set(["redaccion@sombrerovueltiao.co"]);
type EditorialEnv = Env & {
  EDITORIAL_DRAFTS_URL: string;
  EDITORIAL_ACCESS_CLIENT_ID: string;
  EDITORIAL_ACCESS_CLIENT_SECRET: string;
};
const editorialEnv = env as EditorialEnv;

function createServer() {
  const server = new McpServer({
    name: "Sombrero Vueltiao Editorial",
    version: "1.1.0",
  });
  server.registerTool(
      "create_draft",
      {
        description:
          "Crea una noticia como BORRADOR en el editor editorial de Sombrero Vueltiao.co. Nunca publica el artículo. Requiere título, cuerpo y opcionalmente resumen y categoría.",
        inputSchema: z.object({
          title: z.string().trim().min(1).max(240).describe("Título de la noticia"),
          body: z.string().trim().min(1).max(100000).describe("Contenido completo de la noticia, preferiblemente en HTML"),
          excerpt: z.string().max(500).optional().describe("Resumen o entradilla"),
          category: z.string().trim().max(80).optional().describe("Categoría editorial; por defecto Actualidad"),
        }),
      },
      async ({ title, body, excerpt, category }) => {
        const props = getMcpAuthContext()?.props as Props | undefined;
        if (!props || !ALLOWED_EMAILS.has(props.email)) {
          return {
            isError: true,
            content: [{ type: "text", text: "No tienes autorización para utilizar las herramientas editoriales de Sombrero Vueltiao." }],
          };
        }

        if (!editorialEnv.EDITORIAL_ACCESS_CLIENT_ID || !editorialEnv.EDITORIAL_ACCESS_CLIENT_SECRET || !editorialEnv.EDITORIAL_DRAFTS_URL) {
          return {
            isError: true,
            content: [{ type: "text", text: "La integración editorial no está configurada: faltan las credenciales de servicio o la URL del editor." }],
          };
        }

        let response: Response;
        try {
          response = await fetch(editorialEnv.EDITORIAL_DRAFTS_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "CF-Access-Client-Id": editorialEnv.EDITORIAL_ACCESS_CLIENT_ID,
              "CF-Access-Client-Secret": editorialEnv.EDITORIAL_ACCESS_CLIENT_SECRET,
            },
            body: JSON.stringify({ title, body, excerpt: excerpt ?? "", category: category ?? "Actualidad" }),
          });
        } catch {
          return {
            isError: true,
            content: [{ type: "text", text: "No fue posible conectar con el editor de Sombrero Vueltiao." }],
          };
        }

        const responseText = await response.text();
        if (!response.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: `El editor rechazó la solicitud (HTTP ${response.status}). Detalle: ${responseText.slice(0, 1200)}` }],
          };
        }

        let result: any;
        try {
          result = JSON.parse(responseText);
        } catch {
          return {
            isError: true,
            content: [{ type: "text", text: "El editor respondió con un formato inesperado." }],
          };
        }

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              ok: result.ok,
              status: result.status,
              post: result.post,
              message: "Artículo guardado como borrador. No fue publicado.",
            }, null, 2),
          }],
        };
      },
    );

  return server;
}

const mcpHandler = createMcpHandler(createServer);
const apiHandler = {
  fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
    return mcpHandler(request, bindings, ctx);
  },
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
  apiHandler,
  apiRoute: "/mcp",
  authorizeEndpoint: "/authorize",
  clientRegistrationEndpoint: "/register",
  defaultHandler: { fetch: handleAccessRequest as any },
  tokenEndpoint: "/token",
  resourceMetadata: { resource: "https://sombrero-vueltiao-editorial-mcp.sombrerovueltiao.workers.dev/mcp" },
});
