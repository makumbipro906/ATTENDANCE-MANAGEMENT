import "server-only";

import {existsSync, readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {PrismaClient, type Prisma} from "@prisma/client";

import {SYSTEM_PERMISSIONS} from "@/lib/system-permissions";

export type DatabaseRow = Record<string, unknown>;
export type SQLInputValue = string | number | boolean | null | Uint8Array;
type QueryMode = "query" | "execute";
type QueryResult = {rows: DatabaseRow[]; rowCount: number};
type QueryExecutor = (text: string, values: SQLInputValue[], mode: QueryMode) => Promise<QueryResult>;
type PrismaRawClient = Pick<Prisma.TransactionClient, "$queryRawUnsafe" | "$executeRawUnsafe">;

function postgresPlaceholders(sql: string) {
    let parameterIndex = 0;
    let quote: "'" | '"' | null = null;
    let escaped = false;
    let result = "";

    for (let index = 0; index < sql.length; index += 1) {
        const character = sql[index];
        if (quote) {
            result += character;
            if (escaped) {
                escaped = false;
            } else if (character === "\\") {
                escaped = true;
            } else if (character === quote) {
                if (sql[index + 1] === quote) {
                    result += sql[index + 1];
                    index += 1;
                } else {
                    quote = null;
                }
            }
        } else if (character === "'" || character === '"') {
            quote = character;
            result += character;
        } else if (character === "?") {
            parameterIndex += 1;
            result += `$${parameterIndex}`;
        } else {
            result += character;
        }
    }

    return {sql: result, parameterCount: parameterIndex};
}

export class PrismaDatabase {
    constructor(private readonly execute: QueryExecutor) {}

    async query(sql: string, values: SQLInputValue[] = []) {
        const normalized = postgresPlaceholders(sql);
        if (values.length !== normalized.parameterCount) {
            throw new Error(
                `SQL parameter count mismatch: expected ${normalized.parameterCount}, received ${values.length}.`,
            );
        }
        return this.execute(normalized.sql, values, "query");
    }

    async exec(sql: string) {
        await this.execute(sql, [], "execute");
    }

    async run(sql: string, values: SQLInputValue[] = []) {
        const normalized = postgresPlaceholders(sql);
        if (values.length !== normalized.parameterCount) {
            throw new Error(
                `SQL parameter count mismatch: expected ${normalized.parameterCount}, received ${values.length}.`,
            );
        }
        const result = await this.execute(normalized.sql, values, "execute");
        return {changes: result.rowCount};
    }

    prepare(sql: string) {
        const normalized = postgresPlaceholders(sql);
        const query = (values: SQLInputValue[]) => {
            if (values.length !== normalized.parameterCount) {
                throw new Error(
                    `SQL parameter count mismatch: expected ${normalized.parameterCount}, received ${values.length}.`,
                );
            }
            return this.execute(normalized.sql, values, "query");
        };
        const execute = (values: SQLInputValue[]) => {
            if (values.length !== normalized.parameterCount) {
                throw new Error(
                    `SQL parameter count mismatch: expected ${normalized.parameterCount}, received ${values.length}.`,
                );
            }
            return this.execute(normalized.sql, values, "execute");
        };

        return {
            all: async (...values: SQLInputValue[]) => (await query(values)).rows,
            get: async (...values: SQLInputValue[]) => (await query(values)).rows[0],
            run: async (...values: SQLInputValue[]) => {
                const result = await execute(values);
                return {changes: result.rowCount};
            },
        };
    }
}

declare global {
    var orchidPrismaClient: PrismaClient | undefined;
    var orchidPrismaInitialization: Promise<void> | undefined;
    var orchidPrismaDatabase: PrismaDatabase | undefined;
}

function getPrismaClient() {
    if (globalThis.orchidPrismaClient) return globalThis.orchidPrismaClient;

    const configuredUrl = process.env.DATABASE_URL;
    if (!configuredUrl) {
        throw new Error("DATABASE_URL must contain the Supabase PostgreSQL connection string.");
    }

    const databaseUrl = new URL(configuredUrl);
    if (databaseUrl.searchParams.get("sslmode") !== "verify-full") {
        throw new Error("DATABASE_URL must enable sslmode=verify-full.");
    }
    const certificatePath = resolve(process.cwd(), "lib", "supabase", "prod-ca-2021.crt");
    if (!existsSync(certificatePath)) {
        throw new Error("The Supabase PostgreSQL root CA certificate is missing.");
    }
    const connectionLimit = Number(process.env.DATABASE_POOL_MAX ?? 5);
    if (!Number.isInteger(connectionLimit) || connectionLimit < 1) {
        throw new Error("DATABASE_POOL_MAX must be a positive integer.");
    }

    databaseUrl.searchParams.set("sslrootcert", certificatePath);
    databaseUrl.searchParams.set("connection_limit", String(connectionLimit));
    databaseUrl.searchParams.set("pool_timeout", "20");
    globalThis.orchidPrismaClient = new PrismaClient({
        datasources: {db: {url: databaseUrl.toString()}},
    });
    return globalThis.orchidPrismaClient;
}

async function executeWithPrisma(
    client: PrismaRawClient,
    text: string,
    values: SQLInputValue[],
    mode: QueryMode,
): Promise<QueryResult> {
    if (mode === "execute") {
        return {rows: [], rowCount: await client.$executeRawUnsafe(text, ...values)};
    }
    const rows = await client.$queryRawUnsafe<DatabaseRow[]>(text, ...values);
    return {rows, rowCount: rows.length};
}

async function initializeDatabase() {
    const prisma = getPrismaClient();
    if (!globalThis.orchidPrismaInitialization) {
        globalThis.orchidPrismaInitialization = (async () => {
            const migrations = [
                readFileSync(join(process.cwd(), "database", "migrations", "001_initial_schema.sql"), "utf8"),
                readFileSync(join(process.cwd(), "database", "migrations", "002_github_oauth.sql"), "utf8"),
            ];
            for (const migration of migrations) {
                for (const statement of migration.split(/;\s*(?:\r?\n|$)/).filter((item) => item.trim())) {
                    await prisma.$executeRawUnsafe(statement);
                }
            }
            for (const [index, permission] of SYSTEM_PERMISSIONS.entries()) {
                await prisma.$executeRawUnsafe(
                    `INSERT INTO permissions (id, permission_key, description)
                     VALUES ($1, $2, $3) ON CONFLICT (permission_key) DO NOTHING`,
                    `system-permission-${index + 1}`,
                    permission.key,
                    permission.description,
                );
            }
        })().catch((error: unknown) => {
            globalThis.orchidPrismaInitialization = undefined;
            throw error;
        });
    }
    await globalThis.orchidPrismaInitialization;
}

export function getDatabase() {
    if (!globalThis.orchidPrismaDatabase) {
        globalThis.orchidPrismaDatabase = new PrismaDatabase(async (text, values, mode) => {
            await initializeDatabase();
            return executeWithPrisma(getPrismaClient(), text, values, mode);
        });
    }
    return globalThis.orchidPrismaDatabase;
}

export async function query<T extends DatabaseRow = DatabaseRow>(
    text: string,
    values: SQLInputValue[] = [],
) {
    const result = await getDatabase().query(text, values);
    return {rows: result.rows as T[], rowCount: result.rowCount};
}

export async function execute(text: string, values: SQLInputValue[] = []) {
    return getDatabase().run(text, values);
}

export async function withPrismaTransaction<T>(
    work: (database: PrismaDatabase) => T | Promise<T>,
): Promise<T> {
    await initializeDatabase();
    return getPrismaClient().$transaction(
        async (transactionClient) => work(new PrismaDatabase((text, values, mode) =>
            executeWithPrisma(transactionClient, text, values, mode),
        )),
        {maxWait: 10_000, timeout: 30_000},
    );
}
