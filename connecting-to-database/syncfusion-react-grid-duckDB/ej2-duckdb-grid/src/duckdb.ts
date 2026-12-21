import * as duckdb from '@duckdb/duckdb-wasm';

let databasePromise: Promise<duckdb.AsyncDuckDB> | undefined;

async function createDatabase(): Promise<duckdb.AsyncDuckDB> {

    // Step 1: Select a compatible DuckDB-Wasm CDN bundle.
    const bundle = await duckdb.selectBundle(
        duckdb.getJsDelivrBundles()
    );

    if (!bundle.mainWorker || !bundle.mainModule) {
        throw new Error(
            'DuckDB-Wasm did not provide a compatible worker bundle.'
        );
    }

    // Step 2: Create a temporary Blob URL for the worker.
    const workerUrl = URL.createObjectURL(
        new Blob(
            [`importScripts("${bundle.mainWorker}");`],
            { type: 'text/javascript' }
        )
    );

    // Step 3: Start the Web Worker.
    let worker: Worker;

    try {
        worker = new Worker(workerUrl);
    } catch (error) {
        URL.revokeObjectURL(workerUrl);
        throw error;
    }

    // Step 4: Create the DuckDB database instance.
    const database = new duckdb.AsyncDuckDB(
        new duckdb.VoidLogger(),
        worker
    );

    try {
        // Step 5: Initialize DuckDB-Wasm.
        await database.instantiate(
            bundle.mainModule,
            bundle.pthreadWorker
        );

        return database;

    } catch (error) {
        // Stop the worker if initialization fails.
        worker.terminate();
        throw error;

    } finally {
        // Release the temporary Blob URL.
        URL.revokeObjectURL(workerUrl);
    }
}

// Step 6: Reuse the initialized database.
export function getDatabase(): Promise<duckdb.AsyncDuckDB> {

    if (!databasePromise) {
        databasePromise = createDatabase().catch((error) => {
            databasePromise = undefined;
            throw error;
        });
    }

    return databasePromise;
}

// Step 7: Execute SQL queries.
export async function executeQuery(sql: string) {

    const database = await getDatabase();

    const connection = await database.connect();

    try {
        const result = await connection.query(sql);

        return result.toArray().map((row) => row.toJSON());

    } finally {
        await connection.close();
    }
}

let retailTablePromise: Promise<void> | undefined;

export async function initializeRetailSalesTable(): Promise<void> {
    if (retailTablePromise) {
        return retailTablePromise;
    }

    retailTablePromise = (async () => {
        const database = await getDatabase();

        await database.registerFileURL(
            'retail_sales.parquet',
            new URL('/retail_sales.parquet', document.baseURI).href,
            duckdb.DuckDBDataProtocol.HTTP,
            false
        );

        const connection = await database.connect();

        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS retail_sales AS
                SELECT *
                FROM read_parquet('retail_sales.parquet')
            `);

            await connection.query(`
                CREATE UNIQUE INDEX IF NOT EXISTS idx_retail_transaction_id
                ON retail_sales (TransactionID)
            `);

            console.log('Retail sales table initialized successfully');

        } finally {
            await connection.close();
        }
    })().catch((error) => {
        retailTablePromise = undefined;
        throw error;
    });

    return retailTablePromise;
}

export type GridFilter = {
    field?: string;
    operator?: string;
    value?: unknown;
    predicate?: string;
    condition?: string;
    isComplex?: boolean;
    predicates?: GridFilter[];
};

export type GridSort = {
    name?: string;
    direction?: string;
};

export type RetailSalesQuery = {
    skip?: number;
    take?: number;
    sorted?: GridSort[];
    filters?: GridFilter[];
    searches?: GridSearch[];
};

function toSqlValue(value: unknown, field?: string): string {
    if (value === null || value === undefined) {
        return 'NULL';
    }

    if (
        field === 'OrderDate' &&
        (value instanceof Date || typeof value === 'string' || typeof value === 'number')
    ) {
        if (typeof value === 'string') {
            const datePrefix = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
            if (datePrefix) {
                return `'${datePrefix}'`;
            }
        }

        const date = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(date.getTime())) {
            throw new Error('Invalid date filter value.');
        }

        return `'${date.toISOString().slice(0, 10)}'`;
    }

    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new Error('Invalid numeric filter value.');
        }

        return String(value);
    }

    if (typeof value === 'boolean') {
        return value ? 'TRUE' : 'FALSE';
    }

    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) {
            throw new Error('Invalid date filter value.');
        }

        return `'${value.toISOString().slice(0, 10)}'`;
    }

    return `'${String(value).replaceAll("'", "''")}'`;
}

function buildFilterCondition(
    filters: GridFilter[],
    allowedColumns: Set<string>
): string {
    if (!filters.length) {
        return '';
    }

    const buildCondition = (filter: GridFilter): string => {
        if (filter.isComplex && filter.predicates?.length) {
            const conditions = filter.predicates
                .map(buildCondition)
                .filter(Boolean);

            if (!conditions.length) {
                return '';
            }

            const operator =
                filter.condition?.toLowerCase() === 'or'
                    ? ' OR '
                    : ' AND ';

            return `(${conditions.join(operator)})`;
        }

        if (!filter.field || !filter.operator) {
            return '';
        }

        if (!allowedColumns.has(filter.field)) {
            throw new Error(
                `Unsupported filter column: ${filter.field}`
            );
        }

        const column = `"${filter.field}"`;
        const operator = filter.operator.toLowerCase();

        if (filter.value === null || filter.value === undefined) {
            if (operator === 'equal') {
                return `${column} IS NULL`;
            }

            if (operator === 'notequal') {
                return `${column} IS NOT NULL`;
            }

            throw new Error(
                `Unsupported null filter operator: ${filter.operator}`
            );
        }

        const value = toSqlValue(filter.value, filter.field);

        const sqlValue = filter.field === 'OrderDate'
            ? `CAST(${value} AS DATE)`
            : value;
        const comparisonColumn = filter.field === 'OrderDate'
            ? `CAST(${column} AS VARCHAR)`
            : column;

        switch (operator) {
            case 'equal':
                return `${column} = ${sqlValue}`;

            case 'notequal':
                return `${column} <> ${sqlValue}`;

            case 'greaterthan':
                return `${column} > ${sqlValue}`;

            case 'greaterthanorequal':
                return `${column} >= ${sqlValue}`;

            case 'lessthan':
                return `${column} < ${sqlValue}`;

            case 'lessthanorequal':
                return `${column} <= ${sqlValue}`;

            case 'contains':
                return `${comparisonColumn} ILIKE '%' || ${value} || '%'`;

            case 'startswith':
                return `${comparisonColumn} ILIKE ${value} || '%'`;

            case 'endswith':
                return `${comparisonColumn} ILIKE '%' || ${value}`;

            default:
                throw new Error(
                    `Unsupported filter operator: ${filter.operator}`
                );
        }
    };

    let condition = '';

    for (const filter of filters) {
        const nextCondition = buildCondition(filter);
        if (!nextCondition) {
            continue;
        }

        if (!condition) {
            condition = nextCondition;
            continue;
        }

        const operator =
            filter.predicate?.toLowerCase() === 'or'
                ? ' OR '
                : ' AND ';

        condition = `(${condition}${operator}${nextCondition})`;
    }

    return condition;
}

export type GridSearch = {
    fields?: string[];
    key?: string;
    operator?: string;
    ignoreCase?: boolean;
};

function buildSearchCondition(
    searches: GridSearch[],
    allowedColumns: Set<string>
): string {
    if (!searches.length) {
        return '';
    }

    const searchConditions = searches
        .filter(search => String(search.key ?? '').trim() !== '')
        .map(search => {
            const fields = (search.fields ?? [])
                .filter(field => allowedColumns.has(field));

            if (!fields.length) {
                return '';
            }

            const value = toSqlValue(String(search.key).trim());
            const operator = search.operator?.toLowerCase() ?? 'contains';
            const comparison = search.ignoreCase === false ? 'LIKE' : 'ILIKE';

            const conditions = fields.map(field => {
                const column = `"${field}"`;
                const textValue = `CAST(${column} AS VARCHAR)`;

                switch (operator) {
                    case 'equal':
                        return `${textValue} ${comparison} ${value}`;
                    case 'startswith':
                        return `${textValue} ${comparison} ${value} || '%'`;
                    case 'endswith':
                        return `${textValue} ${comparison} '%' || ${value}`;
                    case 'contains':
                        return `${textValue} ${comparison} '%' || ${value} || '%'`;
                    default:
                        throw new Error(
                            `Unsupported search operator: ${search.operator}`
                        );
                }
            });

            return conditions.length
                ? `(${conditions.join(' OR ')})`
                : '';
        })
        .filter(Boolean);

    return searchConditions.join(' AND ');
}


export async function getRetailSalesData(
    query: RetailSalesQuery = {}
) {
    await initializeRetailSalesTable();

    const {
        skip = 0,
        take = 20,
        sorted = [],
        filters = [],
        searches = []
    } = query;

    const safeSkip = Number.isFinite(skip)
        ? Math.max(0, Math.floor(skip))
        : 0;

    const safeTake = Number.isFinite(take)
        ? Math.min(100, Math.max(1, Math.floor(take)))
        : 20;

    // Allow only known dataset columns in SQL.
    const allowedColumns = new Set([
        'TransactionID',
        'OrderDate',
        'CustomerID',
        'CustomerName',
        'StoreID',
        'StoreLocation',
        'Country',
        'State',
        'ProductID',
        'ProductName',
        'Category',
        'Quantity',
        'UnitPrice',
        'TotalAmount',
        'PaymentMethod',
        'OrderStatus'
    ]);

    const filterCondition = buildFilterCondition(filters, allowedColumns);
    const searchCondition = buildSearchCondition(searches, allowedColumns);
    const conditions = [filterCondition, searchCondition].filter(Boolean);
    const whereClause = conditions.length
        ? `WHERE ${conditions.map(condition => `(${condition})`).join(' AND ')}`
        : '';

    const requestedSorts = sorted
    .filter(
        (sort): sort is GridSort & { name: string } =>
            Boolean(sort.name)
    )
    .reverse();

    const orderColumns = requestedSorts
        .map(sort => {
            if (!allowedColumns.has(sort.name)) {
                throw new Error(`Unsupported sort column: ${sort.name}`);
            }

            const direction = sort.direction?.toLowerCase();
            if (
                direction &&
                direction !== 'ascending' &&
                direction !== 'descending'
            ) {
                throw new Error(`Unsupported sort direction: ${sort.direction}`);
            }

            const column = sort.name === 'TransactionID'
                ? 'CAST("TransactionID" AS BIGINT)'
                : `"${sort.name}"`;

            return {
                name: sort.name,
                sql: `${column} ${direction === 'descending' ? 'DESC' : 'ASC'}`
            };
        });

    if (!orderColumns.some(sort => sort.name === 'TransactionID')) {
        orderColumns.push({
            name: 'TransactionID',
            sql: 'CAST("TransactionID" AS BIGINT) ASC'
        });
    }

    const orderBy = `ORDER BY ${orderColumns.map(sort => sort.sql).join(', ')}`;

    const records = await executeQuery(`
    SELECT
        TransactionID,
        OrderDate,
        CustomerID,
        CustomerName,
        StoreID,
        Country,
        State,
        StoreLocation,
        ProductID,
        ProductName,
        Category,
        Quantity,
        CAST(UnitPrice AS DOUBLE) AS UnitPrice,
        CAST(TotalAmount AS DOUBLE) AS TotalAmount,
        PaymentMethod,
        OrderStatus
    FROM retail_sales
    ${whereClause}
    ${orderBy}
    LIMIT ${safeTake}
    OFFSET ${safeSkip}
`);

    const countResult = await executeQuery(`
        SELECT COUNT(*) AS TotalRecords
        FROM retail_sales
        ${whereClause}
    `);

    return {
        result: records,
        count: Number(countResult[0].TotalRecords)
    };
}

// CRUD

export type RetailRecord = {
    State: any;
    Country: any;
    CustomerName: any;
    CustomerID: any;
    TransactionID: number;
    OrderDate: string | number | Date;
    StoreID: number;
    StoreLocation: string;
    ProductID: number;
    ProductName: string;
    Category: string;
    Quantity: number;
    UnitPrice: number;
    TotalAmount: number;
    PaymentMethod: string;
    OrderStatus: string;
};

function formatRetailDateForSql(value: RetailRecord['OrderDate']): string {
    if (typeof value === 'string') {
        const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

        if (dateOnlyMatch) {
            const [, year, month, day] = dateOnlyMatch;
            const date = new Date(
                Date.UTC(Number(year), Number(month) - 1, Number(day))
            );

            if (
                date.getUTCFullYear() !== Number(year) ||
                date.getUTCMonth() !== Number(month) - 1 ||
                date.getUTCDate() !== Number(day)
            ) {
                throw new Error(`Invalid OrderDate: ${value}`);
            }

            return value;
        }
    }

    const date = value instanceof Date
        ? value
        : typeof value === 'string' || typeof value === 'number'
            ? new Date(value)
            : null;

    if (!date || Number.isNaN(date.getTime())) {
        throw new Error(`Invalid OrderDate: ${String(value)}`);
    }

    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

export async function addRetailRecord(
    record: RetailRecord
): Promise<void> {
    await initializeRetailSalesTable();

    const database = await getDatabase();
    const connection = await database.connect();

    try {
        const statement = await connection.prepare(`
            INSERT INTO retail_sales (
                TransactionID,
                CustomerName,
                OrderDate,
                Country,
                ProductName,
                Category,
                Quantity,
                UnitPrice,
                TotalAmount,
                PaymentMethod,
                OrderStatus
            )
            VALUES (
                ?, ?, CAST(? AS DATE), ?, ?, ?, ?, ?, ?, ?, ?
            )
        `);

        try {
            const transactionId = Number(record.TransactionID);
            const quantity = Number(record.Quantity);
            const unitPrice = Number(record.UnitPrice);

            if (
                !Number.isFinite(transactionId) ||
                !Number.isFinite(quantity) ||
                !Number.isFinite(unitPrice)
            ) {
                throw new Error(
                    'Transaction ID, quantity, and unit price must be valid numbers.'
                );
            }

            await statement.query(
                transactionId,
                record.CustomerName,
                formatRetailDateForSql(record.OrderDate),
                record.Country,
                record.ProductName,
                record.Category,
                quantity,
                unitPrice,
                quantity * unitPrice,
                record.PaymentMethod,
                record.OrderStatus
            );
        } finally {
            await statement.close();
        }
    } finally {
        await connection.close();
    }
}

export async function updateRetailRecord(
    record: RetailRecord
): Promise<void> {
    await initializeRetailSalesTable();

    const database = await getDatabase();
    const connection = await database.connect();

    try {
        const statement = await connection.prepare(`
            UPDATE retail_sales
            SET
                OrderDate = CAST(? AS DATE),
                CustomerName = ?,
                Country = ?,
                ProductName = ?,
                Category = ?,
                Quantity = ?,
                UnitPrice = ?,
                TotalAmount = ?,
                PaymentMethod = ?,
                OrderStatus = ?
            WHERE TransactionID = ?
        `);

        try {
            const quantity = Number(record.Quantity);
            const unitPrice = Number(record.UnitPrice);

            if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) {
                throw new Error('Quantity and unit price must be valid numbers.');
            }

            await statement.query(
                formatRetailDateForSql(record.OrderDate),
                record.CustomerName,
                record.Country,
                record.ProductName,
                record.Category,
                quantity,
                unitPrice,
                quantity * unitPrice,
                record.PaymentMethod,
                record.OrderStatus,
                record.TransactionID
            );
        } finally {
            await statement.close();
        }
    } finally {
        await connection.close();
    }
}

export async function deleteRetailRecord(
    transactionId: number
): Promise<void> {
    await initializeRetailSalesTable();

    const database = await getDatabase();
    const connection = await database.connect();

    try {
        const statement = await connection.prepare(`
            DELETE FROM retail_sales
            WHERE TransactionID = ?
        `);

        try {
            await statement.query(transactionId);
        } finally {
            await statement.close();
        }
    } finally {
        await connection.close();
    }
}

export type RetailBatchChanges = {
    addedRecords: RetailRecord[];
    changedRecords: RetailRecord[];
    deletedRecords: RetailRecord[];
};



export async function saveRetailBatchChanges(
    changes: RetailBatchChanges
): Promise<void> {
    await initializeRetailSalesTable();

    const database = await getDatabase();
    const connection = await database.connect();

    let transactionStarted = false;

    try {
        await connection.query('BEGIN TRANSACTION');
        transactionStarted = true;

        // DELETE
        for (const record of changes.deletedRecords) {
            const statement = await connection.prepare(`
                DELETE FROM retail_sales
                WHERE TransactionID = ?
            `);

            try {
                await statement.query(record.TransactionID);
            } finally {
                await statement.close();
            }
        }

        // UPDATE
        for (const record of changes.changedRecords) {
            const statement = await connection.prepare(`
                UPDATE retail_sales
                SET
                    OrderDate = CAST(? AS DATE),
                    CustomerID = ?,
                    CustomerName = ?,
                    StoreID = ?,
                    Country = ?,
                    State = ?,
                    StoreLocation = ?,
                    ProductID = ?,
                    ProductName = ?,
                    Category = ?,
                    Quantity = ?,
                    UnitPrice = ?,
                    TotalAmount = ?,
                    PaymentMethod = ?,
                    OrderStatus = ?
                WHERE TransactionID = ?
            `);

            try {
                await statement.query(
                    formatRetailDateForSql(record.OrderDate),
                    record.CustomerID,
                    record.CustomerName,
                    record.StoreID,
                    record.Country,
                    record.State,
                    record.StoreLocation,
                    record.ProductID,
                    record.ProductName,
                    record.Category,
                    record.Quantity,
                    record.UnitPrice,
                    record.Quantity * record.UnitPrice,
                    record.PaymentMethod,
                    record.OrderStatus,
                    record.TransactionID
                );
            } finally {
                await statement.close();
            }
        }

        // INSERT
        for (const record of changes.addedRecords) {
            const statement = await connection.prepare(`
                INSERT INTO retail_sales (
                    TransactionID,
                    OrderDate,
                    CustomerID,
                    CustomerName,
                    StoreID,
                    Country,
                    State,
                    StoreLocation,
                    ProductID,
                    ProductName,
                    Category,
                    Quantity,
                    UnitPrice,
                    TotalAmount,
                    PaymentMethod,
                    OrderStatus
                )
                VALUES (
                    ?, CAST(? AS DATE), ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?
                )
            `);

            try {
                await statement.query(
                    record.TransactionID,
                    formatRetailDateForSql(record.OrderDate),
                    record.CustomerID ?? null,
                    record.CustomerName,
                    record.StoreID ?? null,
                    record.Country ?? null,
                    record.State ?? null,
                    record.StoreLocation ?? null,
                    record.ProductID ?? null,
                    record.ProductName,
                    record.Category,
                    record.Quantity,
                    record.UnitPrice,
                    record.Quantity * record.UnitPrice,
                    record.PaymentMethod,
                    record.OrderStatus
                );
            } finally {
                await statement.close();
            }
        }

        await connection.query('COMMIT');
        transactionStarted = false;

        console.log('DuckDB batch changes saved successfully');

    } catch (error) {
        if (transactionStarted) {
            try {
                await connection.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('DuckDB rollback failed:', rollbackError);
            }
        }

        throw error;

    } finally {
        await connection.close();
    }
}

