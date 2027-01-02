import type { z } from "zod";

/** Error codes of an endpoint by status. Each code has an explanation in Ukrainian. */
type EndpointErrors = Record<number, Record<string, string>>;

/**
 * What the API documentation says about a route. The texts are in Ukrainian, with the terms
 * from `GLOSSARY.md`. What the registration already knows is not repeated here: the required
 * Permissions, the need for a Session and the errors that come from the shared checks.
 */
export interface RouteDocs {
	summary: string;
	description: string;
	/** The group of the endpoint in the documentation. */
	tag: string;
	/** The schema of the path parameters. Only for the documentation: the handler checks them. */
	params?: z.ZodObject;
	/** The successful response. */
	response: {
		status: number;
		description: string;
		/** The schema of the JSON body. Without it the response has no body. */
		body?: z.ZodType;
	};
	/**
	 * The errors of the handler itself. If the shared checks also return a code, its text here
	 * is added to theirs as an alternative.
	 */
	errors?: EndpointErrors;
}

/** What a route states at registration. */
interface RegisteredRoute {
	method: "get" | "post" | "put";
	/** The path in the format of Express, such as `/users/:id`. */
	path: string;
	/** The schema of the JSON request body. */
	body?: z.ZodType;
	/** Who can use the route. A public route does not have it. */
	access?: {
		permissions: readonly string[];
		allowTemporaryPassword: boolean;
	};
}

/** A described route, with everything that the API documentation shows. */
export interface Endpoint extends RegisteredRoute, Omit<RouteDocs, "errors"> {
	/** All errors except `500 INTERNAL_ERROR`, which every endpoint can return. */
	errors: EndpointErrors;
}

/**
 * Adds the errors of the shared checks to the description of a route.
 * Throws a `TypeError` if the description is missing or incomplete.
 */
export function describeEndpoint(
	route: RegisteredRoute,
	docs: RouteDocs,
): Endpoint {
	// Node.js runs the code without type checking, so the types are not enough.
	if (!docs?.summary || !docs.description || !docs.tag || !docs.response) {
		throw new TypeError(
			`${route.method.toUpperCase()} ${route.path} must have a description for the API documentation`,
		);
	}

	const { access, body } = route;
	const errors: EndpointErrors = {};
	if (body || docs.params) {
		errors[400] = { VALIDATION_ERROR: "Некоректне тіло запиту або URL." };
	}
	if (access) {
		errors[401] = { UNAUTHENTICATED: "Немає активної Сесії." };
		const forbidden = {
			...(!access.allowTemporaryPassword && {
				PASSWORD_CHANGE_REQUIRED:
					"Спочатку потрібно замінити Тимчасовий пароль.",
			}),
			...(access.permissions.length > 0 && {
				FORBIDDEN: "Бракує потрібного Дозволу.",
			}),
		};
		if (Object.keys(forbidden).length > 0) {
			errors[403] = forbidden;
		}
	}
	for (const [status, codes] of Object.entries(docs.errors ?? {})) {
		const explained = { ...errors[Number(status)] };
		for (const [code, text] of Object.entries(codes)) {
			explained[code] = explained[code]
				? `${explained[code]} Або: ${text}`
				: text;
		}
		errors[Number(status)] = explained;
	}
	return { ...route, ...docs, errors };
}
