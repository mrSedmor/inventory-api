import { createRequire } from "node:module";
import { Router } from "express";
import type { Endpoint } from "../../endpoint.ts";
import { buildDocument } from "./document.ts";

// This module needs development dependencies, so only `server.ts` loads it, and only on demand.

// Nothing else from the package is served. Resolved here, so that a missing package is an
// error at startup.
const { resolve } = createRequire(import.meta.url);
const PAGE_FILES = Object.entries({
	"swagger-ui-bundle.js": resolve("swagger-ui-dist/swagger-ui-bundle.js"),
	"swagger-ui.css": resolve("swagger-ui-dist/swagger-ui.css"),
	"favicon-32x32.png": resolve("swagger-ui-dist/favicon-32x32.png"),
});

const PAGE = `<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="utf-8">
<title>API обліку товарів</title>
<link rel="stylesheet" href="/docs/swagger-ui.css">
<link rel="icon" type="image/png" href="/docs/favicon-32x32.png">
</head>
<body>
<div id="swagger-ui"></div>
<script src="/docs/swagger-ui-bundle.js"></script>
<script>
SwaggerUIBundle({
	url: "/openapi.yaml",
	dom_id: "#swagger-ui",
	// By default the page sends the document to an external validator.
	validatorUrl: null,
});
</script>
</body>
</html>
`;

/**
 * Creates the routes of the API documentation. They are registered directly and not with
 * `createPublicRouter`, because they are not a part of the API that they document.
 */
export function createApiDocsRouter(endpoints: readonly Endpoint[]): Router {
	const document = buildDocument(endpoints);
	const router = Router();

	router.get("/openapi.yaml", (_req, res) => {
		res.type("application/yaml").send(document);
	});
	router.get("/docs", (_req, res) => {
		res.type("html").send(PAGE);
	});
	for (const [name, file] of PAGE_FILES) {
		router.get(`/docs/${name}`, (_req, res) => {
			// Express ignores files below a directory whose name starts with a dot,
			// and the path of the project can have one.
			res.sendFile(file, { dotfiles: "allow" });
		});
	}

	return router;
}
