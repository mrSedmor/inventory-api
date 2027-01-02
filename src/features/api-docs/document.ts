import { stringify } from "yaml";
import {
	createDocument,
	type ZodOpenApiOperationObject,
	type ZodOpenApiPathsObject,
	type ZodOpenApiResponsesObject,
} from "zod-openapi";
import packageJson from "../../../package.json" with { type: "json" };
import type { Endpoint } from "../../endpoint.ts";
import { errorSchema } from "../../errors.ts";
import { SESSION_COOKIE_NAME } from "../auth/session-cookie.ts";

const DESCRIPTION = `API для невеликого магазину.

Щоб надсилати запити до захищених ендпоінтів, спочатку виконайте \`POST /auth/login\` на цій сторінці. Браузер збереже cookie Сесії та додаватиме її до наступних запитів. Кнопка «Authorize» не замінює вхід.

Будь-який ендпоінт може повернути \`500 INTERNAL_ERROR\`, якщо на сервері сталася неочікувана помилка.`;

/** Builds the OpenAPI document of the endpoints and returns it as YAML. */
export function buildDocument(endpoints: readonly Endpoint[]): string {
	const paths: ZodOpenApiPathsObject = {};
	for (const endpoint of endpoints) {
		const path = endpoint.path.replace(/:(\w+)/g, "{$1}");
		paths[path] = {
			...paths[path],
			[endpoint.method]: describeOperation(endpoint),
		};
	}

	const document = createDocument({
		openapi: "3.1.0",
		info: {
			title: "API обліку товарів",
			version: packageJson.version,
			description: DESCRIPTION,
		},
		paths,
		components: {
			schemas: { Error: errorSchema },
			securitySchemes: {
				session: {
					type: "apiKey",
					in: "cookie",
					name: SESSION_COOKIE_NAME,
					description: "Cookie Сесії, яку встановлює `POST /auth/login`.",
				},
			},
		},
	});
	// Aliases are valid YAML, but they make the document hard to read.
	return stringify(document, { aliasDuplicateObjects: false });
}

function describeOperation(endpoint: Endpoint): ZodOpenApiOperationObject {
	const { access, body, params, response } = endpoint;
	const responses: ZodOpenApiResponsesObject = {
		[`${response.status}`]: {
			description: response.description,
			...(response.body && {
				content: { "application/json": { schema: response.body } },
			}),
		},
	};
	for (const [status, codes] of Object.entries(endpoint.errors)) {
		responses[status as `${1 | 2 | 3 | 4 | 5}${string}`] = describeError(codes);
	}

	return {
		summary: endpoint.summary,
		description: `${endpoint.description}\n\n${describeAccess(access)}`,
		tags: [endpoint.tag],
		...(access && { security: [{ session: [] }] }),
		...(params && { requestParams: { path: params } }),
		...(body && {
			requestBody: {
				required: true,
				content: { "application/json": { schema: body } },
			},
		}),
		responses,
	};
}

function describeAccess(access: Endpoint["access"]): string {
	if (!access) {
		return "Сесія не потрібна.";
	}
	const permissions = access.permissions.map((name) => `\`${name}\``);
	return [
		permissions.length > 0
			? `Потрібні Дозволи: ${permissions.join(", ")}.`
			: "Потрібна Сесія, але не потрібні Дозволи.",
		access.allowTemporaryPassword
			? "Доступно Користувачу з Тимчасовим паролем."
			: "Недоступно Користувачу, який ще не замінив Тимчасовий пароль.",
	].join("\n\n");
}

/** Describes the errors of one status: the shared format with the possible codes. */
function describeError(codes: Record<string, string>) {
	return {
		description: Object.entries(codes)
			.map(([code, text]) => `- \`${code}\`: ${text}`)
			.join("\n"),
		content: {
			"application/json": {
				schema: {
					allOf: [
						{ $ref: "#/components/schemas/Error" },
						{
							type: "object" as const,
							properties: {
								error: {
									type: "object" as const,
									properties: { code: { enum: Object.keys(codes) } },
								},
							},
						},
					],
				},
			},
		},
	};
}
