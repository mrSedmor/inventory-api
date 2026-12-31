import { parseArgs } from "node:util";
import type { Logger } from "pino";
import { z } from "zod";
import type { Database } from "./db/database.ts";
import {
	createUser,
	createUserSchema,
	describeUser,
	findUserByUsername,
	resetPassword,
	UsernameTakenError,
} from "./features/users/users.ts";

const USAGE = `Usage:
  npm run cli create-user <username> <name> [permission...]
  npm run cli reset-password <username>

Examples:
  npm run cli create-user anna "Anna Smith" "*"
  npm run cli reset-password anna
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

	const [command, username, ...rest] = positionals;
	if (command === "create-user" && username !== undefined) {
		const [name, ...permissions] = rest;
		if (name !== undefined) {
			return runCreateUser({ username, name, permissions }, dependencies);
		}
	}
	if (
		command === "reset-password" &&
		username !== undefined &&
		rest.length === 0
	) {
		return runResetPassword(username, dependencies);
	}
	output.write(USAGE);
	return 1;
}

async function runResetPassword(
	username: string,
	{ db, logger, output }: CliDependencies,
): Promise<number> {
	const found = findUserByUsername(db, username);
	if (!found) {
		output.write(`User "${username}" not found\n`);
		return 1;
	}

	const { user, temporaryPassword } = await resetPassword(db, found.id);
	logger.info(
		{
			actor: "cli",
			action: "user.reset-password",
			target: describeUser(user),
		},
		"Password reset",
	);
	output.write(
		`Reset the password of User "${user.username}".\n` +
			describeTemporaryPassword(temporaryPassword),
	);
	return 0;
}

function describeTemporaryPassword(temporaryPassword: string): string {
	return (
		`Temporary Password: ${temporaryPassword}\n` +
		"It is shown only once and expires in 24 hours.\n"
	);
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
				describeTemporaryPassword(temporaryPassword),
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
