# Inventory API

Inventory API for a small shop. The project is currently a skeleton: it has a database connection and `GET /health`, but no business features.

## Requirements

Node.js 24. It runs the TypeScript files directly, so there is no build step.

## Getting started

```sh
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` returns `200` and `{"status":"ok"}`.

To change the settings, copy `.env.example` to `.env`.

## Scripts

| Command               | Purpose                                                 |
| --------------------- | ------------------------------------------------------- |
| `npm run dev`         | Start with automatic restart and readable logs          |
| `npm start`           | Start with JSON logs                                    |
| `npm test`            | Run the tests once                                      |
| `npm run typecheck`   | Check the types                                         |
| `npm run lint`        | Check the code with Biome                               |
| `npm run lint:fix`    | Fix formatting and safe lint problems                   |
| `npm run db:generate` | Create a migration after a change in `src/db/schema.ts` |

The server applies pending migrations when it starts.

## Structure

- `src/features/<feature>/`: routes, logic and tests of one feature
- `src/db/`: database connection and schema
- `src/app.ts`: builds the Express app
- `src/server.ts`: opens the database and starts the server
- `drizzle/`: generated migrations, committed to git
