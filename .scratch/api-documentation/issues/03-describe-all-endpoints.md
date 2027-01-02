# 03: Describe all endpoints and require a description

Status: ready-for-agent
Blocked by: 02
Spec: `.scratch/api-documentation/spec.md`

**What to build:** The documentation shows all endpoints of the API. A developer who adds a route without a description gets an error at startup, and the project instructions tell agents to update the description together with the endpoint.

- [ ] The remaining endpoints are described: `POST /auth/logout`, `PUT /me/password`, `GET /users`, `POST /users`, `PUT /users/:id/permissions`, `POST /users/:id/activate`, `POST /users/:id/deactivate` and `POST /users/:id/reset-password`
- [ ] Each endpoint lists its exact error codes by status
- [ ] The document shows the limits of a new password (12 to 128 characters) and the Permissions that can be granted. The list of Permissions is built from the one that validates them. A test covers both
- [ ] The rule that the new password differs from the current one is described in words
- [ ] The texts are in Ukrainian and use the terms from `GLOSSARY.md`
- [ ] A route without a description is a type error and an error at startup, for protected and public routes. Tests register such routes directly, like the existing test for a missing Permission list
- [ ] A test compares the routes registered in Express with the endpoints in the document, in both directions. It fails for a route that bypasses the registration
- [ ] The document is still valid OpenAPI 3.1
- [ ] `CLAUDE.md` has a short mandatory rule: a change that adds, changes or removes an endpoint also updates its OpenAPI description, in Ukrainian with the terms from `GLOSSARY.md`, and describes `.refine()` rules explicitly
- [ ] The README section "Adding an endpoint" shows a registration with a description and a body schema
