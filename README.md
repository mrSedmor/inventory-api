# Inventory API

Inventory API for a small shop. The project is currently a skeleton: it has a database connection, `GET /health`, login, password changes, and listing, creating, deactivating and activating Users, changing their Permissions and resetting their passwords, but no business features.

## Requirements

Node.js 24. It runs the TypeScript files directly, so there is no build step.

## Getting started

```sh
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` returns `200` and `{"status":"ok"}`.

To change the settings, copy `.env.example` to `.env`.

## API documentation

`npm run dev` also serves the documentation of the API:

- `http://127.0.0.1:3000/docs`: a Swagger UI page that can send requests
- `http://127.0.0.1:3000/openapi.yaml`: the same description as an OpenAPI 3.1 document

The documentation is built from the code, and its texts are in Ukrainian. Both paths work without a Session.

To log in from the page, open `POST /auth/login`, press "Try it out", enter the username and the password, and press "Execute". The browser stores the Session cookie and sends it with later requests, such as `GET /me`. The "Authorize" button cannot replace the login. The requests are real and change the development database.

The setting `API_DOCS` turns the documentation on with `true` and off with `false`, which is the default. When it is off, both paths behave like unknown paths. `npm run dev` turns it on through `dev.env`, which is committed to git. Your own `.env` overrides `dev.env`: set `API_DOCS=false` there to check the production behavior. `npm start` does not read `dev.env`.

The documentation needs development dependencies. If it is on and they are not installed, the server does not start.

## Creating the first Administrator

There is no public registration. Create the first Administrator, a User with the `*` Permission, on the server:

```sh
npm run cli create-user anna "Anna Smith" "*"
```

The command prints a Temporary Password. It is shown only once and expires after 24 hours.

The arguments are the username, the name and zero or more Permissions. Keep the quotes around `*`, otherwise the shell can replace it with file names. The command uses the same settings as the server and creates the database if it does not exist. It writes its log to stderr.

## Resetting a password from the CLI

If the only Administrator forgets their password, nobody can reset it through the API. Reset it on the server:

```sh
npm run cli reset-password anna
```

The username works in any letter case. The command prints a new Temporary Password, ends all Sessions of the User and works for any User. It can run while the server is running. It does not activate a Deactivated User.

A reset does not lift a block after [failed logins](#failed-logins). To log in at once from the blocked IP address, restart the server.

## Logging in

Send the username and the password as JSON. The username works in any letter case:

```sh
curl -i http://127.0.0.1:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"anna","password":"<password>"}'
```

The response has the User's data and sets the Session cookie `__Host-session`. Browsers send it back automatically. With other clients, send it explicitly:

```sh
curl http://127.0.0.1:3000/me -H "Cookie: __Host-session=<token>"
```

`GET /me` returns the User's own data. A User can have several Sessions at the same time.

A Session ends 24 hours after login or after 30 minutes without requests. Activity is recorded at most once in 5 minutes, so an idle Session can end up to 5 minutes earlier. `POST /auth/logout` ends the current Session and returns `204`. A login that sends a valid Session cookie replaces that Session.

Only `GET /health` and `POST /auth/login` work without a Session, and also the [API documentation](#api-documentation) when it is on. Every other path returns `401 UNAUTHENTICATED`.

The cookie is always `Secure`, so the browser client needs HTTPS. Over local HTTP it may not work in Safari.

### Failed logins

After 5 failed logins with the same username from the same IP address, further ones return `429 TOO_MANY_LOGIN_ATTEMPTS` for 15 minutes, even with the correct password. A count is dropped 15 minutes after its last failed login. A successful login clears it at once. So does a restart, because the count is only in memory.

Behind a proxy, set `TRUST_PROXY` to the number of proxies between the clients and the API, usually `1`. The API then takes the client's address from the `X-Forwarded-For` header. The value must be exact:

- Too low: all clients seem to have the address of a proxy, so one client can block a username for everyone.
- Too high: clients can choose their own address and avoid the limit.

The default is `0`: the header is ignored.

## Changing the password

A Temporary Password works for login for 24 hours. Until it is replaced, the User can only change the password, read `GET /me` and log out. Other endpoints return `403 PASSWORD_CHANGE_REQUIRED`.

```sh
curl -i -X PUT http://127.0.0.1:3000/me/password \
  -H "Cookie: __Host-session=<token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"<password>","newPassword":"<new password>"}'
```

The new password must have 12 to 128 characters and differ from the current one. A change returns `204` and ends the User's other Sessions.

## Managing Users

| Endpoint | Permission | Result |
| --- | --- | --- |
| `GET /users` | `users:read` | `200` and a list of all Users |
| `POST /users` | `users:create` | `201`, the new User and a Temporary Password |
| `PUT /users/:id/permissions` | `users:update-permissions` | `200` and the changed User |
| `POST /users/:id/deactivate` | `users:set-active` | `200` and the User |
| `POST /users/:id/activate` | `users:set-active` | `200` and the User |
| `POST /users/:id/reset-password` | `users:reset-password` | `200` and a Temporary Password |

```sh
curl -i http://127.0.0.1:3000/users \
  -H "Cookie: __Host-session=<token>" \
  -H "Content-Type: application/json" \
  -d '{"username":"boris","name":"Boris Brown","permissions":["users:read"]}'
```

The response has the fields `user` and `temporaryPassword`. The Temporary Password is shown only once. `permissions` is required, but can be an empty list.

`*` grants everything and `users:*` grants every action on Users, including ones added later. Users can grant only Permissions that they hold, otherwise the response is `403 FORBIDDEN`. For `users:*`, they need `users:*` or `*`: all single `users` Permissions are not enough. The CLI does not have this limit.

`PUT /users/:id/permissions` replaces the whole set and applies from the User's next request:

```sh
curl -i -X PUT http://127.0.0.1:3000/users/2/permissions \
  -H "Cookie: __Host-session=<token>" \
  -H "Content-Type: application/json" \
  -d '{"permissions":["users:read","users:create"]}'
```

The actor's Permissions must cover both the User's current set and the new one, otherwise the response is `403 FORBIDDEN`. This also applies to one's own Permissions, so Users can only reduce them. The last active Administrator cannot lose `*`: the response is `409 LAST_ADMINISTRATOR`.

Deactivation ends all Sessions of the User at once and blocks their login. Activation lets them log in again with their existing password, but does not bring back old Sessions. Repeating either action changes nothing. The actor's Permissions must cover the User's Permissions, otherwise the response is `403 FORBIDDEN`. The last active Administrator cannot be deactivated: the response is `409 LAST_ADMINISTRATOR`.

A password reset ends all Sessions of the User, and the old password stops working. The response has the field `temporaryPassword`, which is shown only once. The actor's Permissions must cover the User's Permissions, otherwise the response is `403 FORBIDDEN`. So is a reset of one's own password: use `PUT /me/password` instead. A reset does not activate a Deactivated User.

## Adding an endpoint

Register the route with `createProtectedRouter`. State its required Permissions and describe it for the [API documentation](#api-documentation) in the option `docs`:

```ts
const itemSchema = z
	.object({
		id: z.int().meta({ description: "Ідентифікатор товару." }),
		name: z.string().meta({ description: "Назва товару." }),
	})
	.meta({ id: "Item", description: "Товар." });

const createItemSchema = z.object({
	name: z.string().trim().min(1).meta({ description: "Назва товару." }),
});

routes.post(
	"/items",
	["items:create"],
	(req, res) => {
		res.status(201).json(createItem(db, req.body));
	},
	{
		body: createItemSchema,
		docs: {
			summary: "Створити товар",
			description: "Створює товар із заданою назвою.",
			tag: "Товари",
			response: {
				status: 201,
				description: "Товар створено.",
				body: itemSchema,
			},
			errors: {
				409: { NAME_TAKEN: "Товар із такою назвою вже існує." },
			},
		},
	},
);
```

**Permissions.** The User must hold all Permissions in the list, otherwise the response is `403 FORBIDDEN`. An empty list means that a Session is enough. Add a new Permission to `KNOWN_PERMISSIONS` in `src/features/users/permissions.ts`.

**Temporary Password.** The route is closed to Users with a Temporary Password, unless it has the option `allowTemporaryPassword: true`.

**Request body.** If the endpoint has one, state its Zod schema in the option `body`. The registration then parses and validates the JSON, and `req.body` has the typed data. The documentation shows the same schema.

**Description.** Write the texts in Ukrainian, with the terms from `GLOSSARY.md`:

- `response.body` is the schema of the successful response. Leave it out if the response has no body.
- `errors` has the error codes of the handler by status. The required Permissions, the need for a Session and the errors of the shared checks are added automatically. If the handler returns a shared code for one more reason, such as `FORBIDDEN`, state only that reason as a full sentence: it is added to the shared text as an alternative.
- `params` is the schema of the path parameters, such as `:id`. It is only shown: the handler still checks them.
- The documentation does not get the rules of `.refine()` by itself. Describe them with `.meta()`, as `newPassword` in `src/features/users/users.ts` does.

A missing list of Permissions or a missing description is a type error and stops the application at startup.

A route that works without a Session is registered with `createPublicRouter`. It has the same options `body` and `docs`, but no list of Permissions.

**Tests.** In a test, build the application with `createCheckedApp` from `src/checked-app.ts`, not with `createApp`. It compares every response of a described route with its description: status, error code and body. A difference fails the test at its end and is shown with the method, the path and the status. Correct the description, unless the response itself is wrong.

## Scripts

| Command               | Purpose                                                 |
| --------------------- | ------------------------------------------------------- |
| `npm run dev`         | Start with automatic restart and readable logs          |
| `npm start`           | Start with JSON logs                                    |
| `npm run cli`         | Run an administration command, such as `create-user`    |
| `npm test`            | Run the tests once                                      |
| `npm run typecheck`   | Check the types                                         |
| `npm run lint`        | Check the code with Biome                               |
| `npm run lint:fix`    | Fix formatting and safe lint problems                   |
| `npm run db:generate` | Create a migration after a change in `src/db/schema.ts` |

The server and the CLI apply pending migrations when they start.

## Structure

- `src/features/<feature>/`: routes, logic and tests of one feature
- `src/db/`: database connection and schema
- `src/endpoint.ts`: the description of a route for the API documentation
- `src/app.ts`: builds the Express app
- `src/checked-app.ts`: builds the app for tests and checks its responses against their descriptions
- `src/server.ts`: opens the database and starts the server
- `src/cli.ts`: the CLI commands
- `src/cli-main.ts`: opens the database and runs a CLI command
- `drizzle/`: generated migrations, committed to git
