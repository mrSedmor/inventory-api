import { parseArgs } from "node:util";
import type { Logger } from "pino";
import { z } from "zod";
import type { Database } from "./db/database.ts";
import {
	createUser,
	createUserSchema,
	describeUser,
	UsernameTakenError,
} from "./features/users/users.ts";

const USAGE = `Usage:
  npm run cli create-user <username> <name> [permission...]

Example:
  npm run cli create-user anna "Anna Smith" "*"
`;

export interface CliDependencies {
	db: Database;
	logger: Logger;
	output: { write(text: string): unknown };
}

/** Runs one CLI command and returns the exit code of the process. */
export async function runCli(
	args: string[],
	dependencies: CliDependencies,
): Promise<number> {
	const { output } = dependencies;

	let positionals: string[];
	try {
		// No options are defined, so any option is an error.
		({ positionals } = parseArgs({ args, allowPositionals: true }));
	} catch (error) {
		output.write(`${error instanceof Error ? error.message : error}\n`);
		return 1;
	}

	const [command, username, name, ...permissions] = positionals;
	if (
		command !== "create-user" ||
		username === undefined ||
		name === undefined
	) {
		output.write(USAGE);
		return 1;
	}
	return runCreateUser({ username, name, permissions }, dependencies);
}

async function runCreateUser(
	input: z.input<typeof createUserSchema>,
	{ db, logger, output }: CliDependencies,
): Promise<number> {
	const parsed = createUserSchema.safeParse(input);
	if (!parsed.success) {
		output.write(`Invalid input:\n${z.prettifyError(parsed.error)}\n`);
		return 1;
	}

	try {
		const { user, temporaryPassword } = await createUser(db, parsed.data);
		logger.info(
			{ actor: "cli", action: "user.create", target: describeUser(user) },
			"User created",
		);
		output.write(
			`Created User "${user.username}".\n` +
				`Temporary Password: ${temporaryPassword}\n` +
				"It is shown only once and expires in 24 hours.\n",
		);
		return 0;
	} catch (error) {
		if (error instanceof UsernameTakenError) {
			output.write(`${error.message}\n`);
			return 1;
		}
		throw error;
	}
}
