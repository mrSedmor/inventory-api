# 02: Show the API documentation in development

Status: ready-for-agent
Blocked by: 01
Spec: `.scratch/api-documentation/spec.md`

**What to build:** After `npm run dev`, a developer opens `/docs`, logs in from the page and sends `GET /me`. The same description is available as YAML at `/openapi.yaml`. In production, neither path exists. Three endpoints are described: `GET /health`, `POST /auth/login` and `GET /me`. The description of a route is still optional; ticket 03 makes it required.

Descriptions:

- [ ] A route can be registered with a description: summary, description, tag, path parameters, successful response, and its own errors by status and code
- [ ] The registration derives the required Permissions, the cookie security scheme, and the shared `400`, `401` and `403` responses as listed in the spec. Routes do not repeat them
- [ ] The User and the shared error format are reusable components. `500 INTERNAL_ERROR` is described once, in the general description
- [ ] The texts are in Ukrainian and use the terms from `GLOSSARY.md`. Paths, field names, schema names and error codes are in English

Document and page:

- [ ] `GET /openapi.yaml` returns an OpenAPI 3.1 document as YAML, and a test confirms that it is valid
- [ ] `GET /docs` returns a Swagger UI page that shows the document. Both paths work without a Session and are not in the document
- [ ] Only an explicit list of files from `swagger-ui-dist` is served. A test shows that `/docs/package.json` behaves like an unknown path
- [ ] The page loads nothing from other servers, and the external validator is off

Enabling:

- [ ] `API_DOCS` accepts `true` and `false`, and the default is `false`. Any other value is a configuration error
- [ ] When it is off, both paths return `401` without a Session and `404` with one
- [ ] `npm run dev` enables it through the committed `dev.env`, and a developer's `.env` overrides that file. `npm start` does not read `dev.env`
- [ ] The documentation code is loaded only when the setting is on, and building the application stays synchronous
- [ ] If the setting is on and the packages are missing, the server does not start and says what is missing
- [ ] `swagger-ui-dist`, `zod-openapi`, `yaml` and `@seriousme/openapi-schema-validator` are development dependencies. Without them, the server starts when the setting is off
- [ ] The installation analytics of `@scarf/scarf` are turned off before the packages are installed

Project documentation, in English:

- [ ] The README describes `/docs`, `/openapi.yaml`, `API_DOCS`, `dev.env` and how to log in from the page. Its statement about the paths that work without a Session is corrected
- [ ] `.env.example` has `API_DOCS` only as a commented-out line, because an active `false` would override `dev.env`

The user checks by hand: open the page in a browser, log in and send `GET /me`.
