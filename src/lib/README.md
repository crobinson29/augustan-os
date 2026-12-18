# lib

Shared logic used across the app: money math, the database connection, date helpers.

Money rule: never store or calculate money with floating-point numbers (e.g. `0.1 + 0.2`).
Use whole cents (integers) or an exact decimal type.
