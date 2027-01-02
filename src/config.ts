import { z } from "zod";

const configSchema = z.object({
	PORT: z.coerce.number().int().min(1).max(65535).default(3000),
	HOST: z.string().min(1).default("127.0.0.1"),
	DATABASE_PATH: z.string().min(1).default("./data/inventory.db"),
	LOG_LEVEL: z
		.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
		.default("info"),
	// Not `z.coerce`, which reads an empty value as 0.
	TRUST_PROXY: z
		.string()
		.regex(/^\d+$/, "Must be the number of trusted proxies, 0 or more")
		.transform(Number)
		.default(0),
	// Not `z.stringbool`, which also accepts values such as `1` and `yes`.
	API_DOCS: z
		.enum(["true", "false"])
		.transform((value) => value === "true")
		.default(false),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
	const result = configSchema.safeParse(env);
	if (!result.success) {
		throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
	}
	return result.data;
}
