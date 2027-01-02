# Inventory

The stock of a small shop and the warehouse staff who work with it.

## Language

**User**:
A warehouse employee who has a personal account in the system. Every User is an employee, so there is no separate Employee term.
_Ukrainian_: Користувач
_Avoid_: Employee, account, member

**Permission**:
The right to do one action on one kind of resource, or a wildcard that covers several such rights, including ones added later.
_Ukrainian_: Дозвіл
_Avoid_: Role, privilege, scope

**Cover**:
One User covers another when every right granted by the other's Permissions is also granted by their own. Equal Permissions cover each other.
_Ukrainian_: Покривати
_Avoid_: Outrank, senior to

**Temporary Password**:
A short-lived password that the system generates for a new User or for one who forgot theirs. The User must replace it with their own before doing anything else.
_Ukrainian_: Тимчасовий пароль
_Avoid_: Initial password, one-time password, invite

**Administrator**:
A User who holds the `*` Permission, and so can do everything. It is a description of a User, not a role.
_Ukrainian_: Адміністратор
_Avoid_: Superuser, root

**Session**:
The period in which a User stays authenticated after one login. A User can have several Sessions at the same time.
_Ukrainian_: Сесія
_Avoid_: Token, login

**Deactivated User**:
A User who can no longer log in but stays on record. Users are never deleted.
_Ukrainian_: Деактивований Користувач
_Avoid_: Deleted user, blocked user
