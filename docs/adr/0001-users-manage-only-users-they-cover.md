# Users can manage only the Users they Cover

Permissions such as `users:create` and `users:reset-password` could let their holder gain more access: by creating an Administrator, or by resetting an Administrator's password and logging in as them. So a User can grant only Permissions they hold themselves. They can reset the password, change the Permissions, or change the active state only of a User they Cover. A change of Permissions requires covering both the old and the new set.

## Considered Options

- **Require strictly more Permissions than the other User**: rejected, because two Administrators could not help each other, and equal Permissions give the actor nothing new.
- **Check only the actor's Permission for the action**: rejected, because most of the user-management Permissions would then be enough to get `*`.

## Consequences

- A User with the right Permission can still get `403` when the other User holds Permissions that they lack. This is intended.
- The CLI does not apply this rule, because access to the server already means full control.
- Permissions are granted directly to Users only because roles are not needed yet, not because they were rejected. Add roles if groups of Users start to share the same sets of Permissions. The rule must then compare the Permissions that result from the roles.
