import {
	randomBytes,
	randomInt,
	type ScryptOptions,
	scrypt,
} from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify<string, Buffer, number, ScryptOptions, Buffer>(
	scrypt,
);

// One of the scrypt settings that OWASP recommends. It needs 32 MiB per hash.
const COST_LOG2 = 15;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 3;
const MAX_MEMORY = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

const TEMPORARY_PASSWORD_LENGTH = 16;
// 32 characters, without ones that look alike: 0 and o, 1 and l.
const TEMPORARY_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** Returns `$scrypt$ln=<log2 of N>,r=<r>,p=<p>$<salt>$<key>`, with salt and key in base64. */
export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(SALT_BYTES);
	const key = await scryptAsync(password, salt, KEY_BYTES, {
		N: 2 ** COST_LOG2,
		r: BLOCK_SIZE,
		p: PARALLELIZATION,
		maxmem: MAX_MEMORY,
	});
	const parameters = `ln=${COST_LOG2},r=${BLOCK_SIZE},p=${PARALLELIZATION}`;
	return `$scrypt$${parameters}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export function generateTemporaryPassword(): string {
	return Array.from(
		{ length: TEMPORARY_PASSWORD_LENGTH },
		() =>
			TEMPORARY_PASSWORD_ALPHABET[
				randomInt(TEMPORARY_PASSWORD_ALPHABET.length)
			],
	).join("");
}
