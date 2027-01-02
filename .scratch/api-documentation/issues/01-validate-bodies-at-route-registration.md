# 01: Validate request bodies at route registration

Status: ready-for-agent
Blocked by: None (can start immediately)
Spec: `.scratch/api-documentation/spec.md`

**What to build:** A route states the schema of its request body when it is registered. The registration parses and validates the body, and the handler gets the validated, typed data. The API behaves exactly as before. This prepares the next tickets, where the same schema also goes to the documentation.

- [ ] A protected route can be registered with a body schema. The registration then adds the JSON parser and the validation
- [ ] Public routes have a similar registration, without Permissions and without a Session. `GET /health` and `POST /auth/login` use it
- [ ] Login, password change, User creation and change of Permissions get their data from the registration and no longer parse or validate the body themselves
- [ ] The order of checks stays: Session, JSON parsing, Temporary Password and Permissions, body validation, handler
- [ ] Malformed JSON from a User without the required Permission still gives `400`, and a well-formed but invalid body still gives `403`. Tests cover both
- [ ] The login limit still applies after the body validation
- [ ] An invalid User id in the path still gives `404`
- [ ] Statuses, error codes and messages do not change, and the existing API tests pass with unchanged expectations
