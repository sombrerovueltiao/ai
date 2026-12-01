import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { z } from "zod";
import { handleAccessRequest } from "./access-handler";
import type { Props } from "./workers-oauth-utils";

const ALLOWED_EMAILS = new Set(["redaccion@sombrerovueltiao.co"]);

function createServer() {
	const server = new McpServer({
		name: "Sombrero Vueltiao Editorial",
		version: "1.0.0",
	});
	const props = getMcpAuthContext()?.props as Props | undefined;

	if (props && ALLOWED_EMAILS.has(props.email.toLowerCase())) {
		server.registerTool(
			"crear_borrador_articulo",
			{
				description:
					"Crea un artículo como BORRADOR en el editor de Sombrero Vueltiao. Nunca publica el artículo. Requiere título y cuerpo; admite resumen y categoría.",
				inputSchema: z.object({
					title: z.string().trim().min(1).max(240).describe("Título del artículo"),
					body: z.string().trim().min(1).max(100000).describe("Contenido completo del artículo en HTML o texto"),
					excerpt: z.string().trim().max(500).optional().describe("Resumen o entradilla"),
					category: z.string().trim().max(80).optional().describe("Categoría editorial; por defecto Actualidad"),
				}),
			},
			async ({ title, body, excerpt, category }) => {
				const required = [
					env.EDITORIAL_API_URL,
					env.EDITORIAL_SERVICE_TOKEN_ID,
					env.EDITORIAL_SERVICE_TOKEN_SECRET,
				];
				if (required.some((value) => !value)) {
					return {
						content: [{ type: "text", text: "La integración editorial aún no está configurada completamente." }],
						isError: true,
					};
				}

				const response = await fetch(env.EDITORIAL_API_URL, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"CF-Access-Client-Id": env.EDITORIAL_SERVICE_TOKEN_ID,
						"CF-Access-Client-Secret": env.EDITORIAL_SERVICE_TOKEN_SECRET,
					},
					body: JSON.stringify({
						title,
						body,
						excerpt: excerpt ?? "",
						category: category ?? "Actualidad",
					}),
				});

				const result = await response.json().catch(() => null) as
					| { ok?: boolean; status?: string; post?: { id?: number; title?: string }; error?: string }
					| null;

				if (!response.ok || !result?.ok || result.status !== "draft") {
					return {
						content: [{
							type: "text",
							text: `No se pudo guardar el borrador (HTTP ${response.status}). ${result?.error ?? "Respuesta no válida del editor."}`,
						}],
						isError: true,
					};
				}

				return {
					content: [{
						type: "text",
						text: `Borrador creado correctamente. ID: ${result.post?.id ?? "no informado"}. Título: ${result.post?.title ?? title}. Estado: BORRADOR. No se publicó.`,
					}],
				};
			},
		);
	}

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
	resourceMetadata: { resource: env.MCP_RESOURCE },
});
