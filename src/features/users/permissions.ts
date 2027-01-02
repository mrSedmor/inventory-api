import { z } from "zod";

const KNOWN_PERMISSIONS = [
	"users:read",
	"users:create",
	"users:update-permissions",
	"users:set-active",
	"users:reset-password",
] as const;

export type KnownPermission = (typeof KNOWN_PERMISSIONS)[number];

const GRANTABLE_PERMISSIONS = new Set<string>([
	"*",
	...KNOWN_PERMISSIONS.map(wildcardOf),
	...KNOWN_PERMISSIONS,
]);

/** Returns the wildcard over the resource of the Permission, such as `users:*`. */
function wildcardOf(permission: string): string {
	return `${permission.split(":")[0]}:*`;
}

/** A known Permission, `*`, or `resource:*` for a known resource. */
export const permissionSchema = z
	.string()
	.refine((value) => GRANTABLE_PERMISSIONS.has(value), {
		error: ({ input }) => `Unknown Permission "${input}"`,
	})
	// The JSON Schema does not get the rule of `refine` by itself.
	.meta({
		enum: [...GRANTABLE_PERMISSIONS],
		description:
			"Дозвіл. `*` надає всі права, а `users:*` — усі дії з Користувачами, зокрема додані пізніше.",
	});

/** Checks for a single known Permission. Wildcards are not included. */
export function isKnownPermission(value: unknown): value is KnownPermission {
	return KNOWN_PERMISSIONS.some((permission) => permission === value);
}

/**
 * Checks that the held Permissions grant every right that the others grant.
 * Rights added later count too, so all single `users` Permissions do not cover `users:*`.
 */
export function coversPermissions(
	held: readonly string[],
	others: readonly string[],
): boolean {
	return others.every(
		(permission) =>
			held.includes("*") ||
			held.includes(permission) ||
			held.includes(wildcardOf(permission)),
	);
}
