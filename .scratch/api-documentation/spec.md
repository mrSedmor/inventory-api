# API documentation

Status: ready-for-agent

Terms are defined in `GLOSSARY.md`, with their Ukrainian equivalents.

## Problem Statement

The API is described only in the README, as prose and a partial table. Nobody can see all endpoints, their inputs, responses and error codes in one place, or try a request without writing `curl` commands. Nothing checks that the description matches the code, so it can become wrong without anyone noticing. An agent that adds or changes an endpoint is not told to update it.

## Solution

Every endpoint is described in an OpenAPI document that is built from the code. In development, a page shows the document and can send requests to the running API. In production, neither the document nor the page exists.

An endpoint without a description stops the application at startup. The API tests fail if a response differs from its description. The project instructions require the description to change together with the endpoint. The texts in the document are in Ukrainian, so that its readers understand them easily.

## User Stories

### Reading the documentation

1. As a developer, I want to see all endpoints on one page, so that I know what the API can do.
2. As a developer, I want each endpoint to have a summary and a description in Ukrainian, so that I understand it quickly.
3. As a developer, I want the same Ukrainian word for the same domain term everywhere, so that I do not confuse terms.
4. As a developer, I want to see the request body with its fields and limits, so that I can send valid input.
5. As a developer, I want to see the list of Permissions that can be granted, so that I do not have to guess their spelling.
6. As a developer, I want to see the length limits of a new password, so that I know why one is rejected.
7. As a developer, I want to see the body of each successful response, so that I can use its fields.
8. As a developer, I want to see the exact error codes of each endpoint by status, so that I can handle each one.
9. As a developer, I want to see which Permissions an endpoint requires, so that I know why I get `403`.
10. As a developer, I want to see whether an endpoint needs a Session, so that I know when to log in first.
11. As a developer, I want to see whether an endpoint is open to a User with a Temporary Password, so that I know what works before the password is replaced.
12. As a developer, I want endpoints to be grouped by topic, so that I can find one quickly.
13. As a developer, I want to get the document as YAML, so that I can read it or import it into another tool.

### Trying requests

14. As a developer, I want to send requests from the page, so that I can test an endpoint without another client.
15. As a developer, I want to log in from the page and stay logged in, so that I can test protected endpoints.
16. As a developer, I want the page to work without a Session, so that I can open it before logging in.
17. As a developer, I want the page to work without internet access, so that I do not depend on a CDN.

### Hiding the documentation

18. As an operator, I want the documentation to be off by default, so that a forgotten setting does not publish it.
19. As an operator, I want disabled documentation to look like any unknown path, so that its existence is not revealed.
20. As an operator, I want a production installation without the documentation packages, so that it stays small.
21. As an operator, I want a clear startup error if the documentation is enabled but its packages are missing, so that I know what to fix.
22. As an operator, I want only the files that the page needs to be served, so that nothing else from the package is exposed.
23. As a developer, I want `npm run dev` to enable the documentation, so that it works without setup.
24. As a developer, I want to disable it in my own `.env`, so that I can check the production behavior.
25. As a developer, I want the page not to send the API description to an external service, so that it stays private.
26. As a developer, I want `npm install` not to send analytics, so that nothing about my installation is shared.

### Keeping it correct

27. As a developer, I want an error at startup when a route has no description, so that I cannot forget it.
28. As a developer, I want the request body to be checked with the same schema that the document shows, so that they cannot differ.
29. As a developer, I want a test to fail when a response has an undocumented status, error code or field, so that I notice the difference.
30. As a developer, I want a test to fail when a route bypasses the registration with a description, so that no endpoint stays hidden.
31. As a developer, I want a test to confirm that the document is valid OpenAPI, so that other tools can read it.
32. As a maintainer, I want the project instructions to require agents to update the documentation with the endpoint, so that I do not have to ask each time.
33. As an agent, I want the steps for describing an endpoint in the README, so that I do it in the same way as before.
34. As an API client, I want existing requests and responses to stay the same, so that nothing breaks.

## Implementation Decisions

### Route registration

- A route is registered together with its description: summary, description, tag, path parameters, request body schema if there is one, successful response, and its own errors by status and code.
- `createProtectedRouter` requires the description in addition to the list of Permissions. Public routes (`GET /health` and `POST /auth/login`) use a similar registration without Permissions and without a Session.
- A missing description is a type error, and also an error at startup, because Node.js runs the code without type checking. This is how a missing Permission list already works.
- The registration derives these parts, and the route does not repeat them:
  - the required Permissions, shown in the description of the endpoint
  - the need for a Session, as a cookie security scheme for `__Host-session`
  - `401 UNAUTHENTICATED` for every protected route
  - `403 FORBIDDEN` for a route with Permissions
  - `403 PASSWORD_CHANGE_REQUIRED` for a route that is closed to Users with a Temporary Password
  - `400 VALIDATION_ERROR` for a route with a request body or path parameters
- `500 INTERNAL_ERROR` is described once, in the general description of the API.

### Request bodies

- If a route states a body schema, the registration adds the JSON parser and validates the body. The handler gets the validated, typed data. The four handlers with a body no longer parse or validate it themselves: login, password change, User creation and change of Permissions.
- The order of checks stays as it is: Session, JSON parsing, Temporary Password and Permissions, body validation, handler. So malformed JSON still gives `400` before a missing Permission gives `403`.
- Statuses, error codes and messages do not change. The login limit still applies after body validation.
- Handlers still check the User id in the path. An invalid id still gives `404`.

### Schemas

- Response bodies get Zod schemas. The User and the shared error format are reusable components of the document.
- Zod does not export `.refine()` rules, so they are added to the metadata of the schemas:
  - the new password has a minimum length of 12 and a maximum of 128
  - a Permission is an enumeration, built from the same list in code that validates it
  - the rule that the new password differs from the current one is described in words
- The documented request schema describes the input, before transforms such as lower-casing the username.

### Language

- Ukrainian: the title, tags, summaries, and the descriptions of endpoints, parameters, fields and responses. Domain terms use the Ukrainian equivalents from `GLOSSARY.md`.
- English: paths, field names, schema names, error codes, and the error messages that the API returns. The controls of Swagger UI also stay in English.

### Document and page

- The document is OpenAPI 3.1, served as YAML at `GET /openapi.yaml`.
- The page is Swagger UI at `GET /docs`, with its own HTML.
- Both work without a Session, because the developer logs in from the page. Neither is described in the document.
- The server sends only an explicit list of files from `swagger-ui-dist`: the main script, the stylesheet and one icon. Any other path under `/docs` behaves like an unknown path.
- The external validator of Swagger UI is turned off (`validatorUrl: null`).

### Enabling

- A new optional setting, `API_DOCS`, is `true` or `false`. The default is `false`, and any other value is a configuration error.
- When it is off, the two paths are not registered. They return `401` without a Session and `404` with one, like any unknown path.
- `npm run dev` turns it on through `dev.env`, which is committed to git. A developer's `.env` overrides `dev.env`. `npm start` does not read `dev.env`.
- The documentation code is loaded only when the setting is on. The server loads it and passes it to the application, so building the application stays synchronous.
- If the setting is on and the packages are not installed, the server does not start and says what is missing.

### Dependencies

- All new packages are development dependencies:
  - `swagger-ui-dist`: the files of the page. `swagger-ui-express` is not used.
  - `zod-openapi`: builds the document from the Zod schemas
  - `yaml`: writes the document as YAML
  - `@seriousme/openapi-schema-validator`: checks the document in tests
- Modules that are also loaded in production do not import these packages at run time. Type imports are allowed.
- The installation analytics of `@scarf/scarf`, a dependency of `swagger-ui-dist`, are turned off with `scarfSettings` in the package manifest.

### Project documentation

Written in English:

- `CLAUDE.md` gets a short mandatory rule: a change that adds, changes or removes an endpoint also updates its OpenAPI description. The texts are in Ukrainian with the terms from `GLOSSARY.md`, and `.refine()` rules are described explicitly.
- The README section "Adding an endpoint" shows the registration with a description and a body schema.
- The README gets a section about `/docs`, `/openapi.yaml`, `API_DOCS` and `dev.env`, including how to log in from the page. Its existing text about the behavior of the API stays. The statement about which paths work without a Session is corrected.
- The example environment file gets `API_DOCS` as a commented-out line. An active `API_DOCS=false` would override `dev.env` for everyone who copies the file to `.env`.

## Testing Decisions

- Tests check external behavior: requests, responses and the served document.
- **HTTP seam (existing)**: build the app with an in-memory database and a silent logger, and send requests with `supertest`, as all API tests already do. No new seam is added.
- A shared test helper wraps the application and compares every response of a described route with its description: status, error code and body. A mismatch fails the test. An extra field in a body is a mismatch.
- All existing API tests build the application through this helper. Only the way they build it changes; their expectations stay the same. This also shows that moving the body validation did not change behavior.
- The helper ignores unknown paths and the methods that Express answers by itself, such as `HEAD` and `OPTIONS`. It accepts `500 INTERNAL_ERROR` for every route.
- The helper itself is checked: an undocumented status, an undocumented error code and an extra field each cause a failure.
- **Direct registration (existing exception)**: a missing description is tested by registering a route directly, like a missing Permission list now.
- New tests over HTTP:
  - the routes registered in Express and the endpoints in the document are the same set, in both directions
  - the document is valid OpenAPI 3.1
  - the document shows the password limits and the Permissions that can be granted
  - the page and the document open without a Session when enabled
  - both behave like unknown paths when disabled, which is also the default
  - a file outside the list, such as `/docs/package.json`, is not served
- The configuration tests cover the default, the valid values and an invalid value of `API_DOCS`.
- Prior art: the tests of the app, health, auth, users, protected router and configuration.
- Tests do not check the meaning of the Ukrainian texts or the page in a browser. Check these by hand: open the page, log in and send a request to a protected endpoint.

## Out of Scope

- Access to the documentation in production, with or without a login.
- Translating the API's error messages or the controls of Swagger UI.
- Documentation of the CLI.
- Generated clients, API versioning and an OpenAPI file committed to git.
- New endpoints, and changes in the behavior of existing ones.
- Validating responses outside tests.

## Further Notes

- The browser stores the `HttpOnly` Session cookie after a login from the page and sends it with later requests. Scripts cannot set the `Cookie` header, so the "Authorize" button of Swagger UI cannot replace the login.
- The cookie is always `Secure`. Over local HTTP this may not work in Safari, as the README already says.
- Requests from the page are real and change the development database.
- The existing endpoints are `GET /health`, `POST /auth/login`, `POST /auth/logout`, `GET /me`, `PUT /me/password`, `GET /users`, `POST /users`, `PUT /users/:id/permissions`, `POST /users/:id/activate`, `POST /users/:id/deactivate` and `POST /users/:id/reset-password`.
