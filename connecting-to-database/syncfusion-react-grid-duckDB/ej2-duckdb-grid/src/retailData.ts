import { getDatabase } from './duckdb';

export async function createRetailSalesDatabase() {
    const database = await getDatabase();
    const connection = await database.connect();

    try {
        await connection.query(`
            CREATE OR REPLACE TABLE retail_sales AS

            WITH products AS (
                SELECT *
                FROM (
                    VALUES
                        (501, 'Laptop', 'Electronics', 1200.00),
                        (502, 'Smartphone', 'Electronics', 850.00),
                        (503, 'Tablet', 'Electronics', 600.00),
                        (504, 'Monitor', 'Electronics', 350.00),
                        (505, 'Keyboard', 'Accessories', 75.00),
                        (506, 'Mouse', 'Accessories', 45.00),
                        (507, 'Headphones', 'Accessories', 150.00),
                        (508, 'Webcam', 'Accessories', 95.00),
                        (509, 'Printer', 'Electronics', 280.00),
                        (510, 'Smartwatch', 'Electronics', 320.00),
                        (511, 'Office Chair', 'Furniture', 450.00),
                        (512, 'Office Desk', 'Furniture', 650.00),
                        (513, 'Bookshelf', 'Furniture', 300.00),
                        (514, 'Desk Lamp', 'Furniture', 85.00),
                        (515, 'External SSD', 'Storage', 180.00),
                        (516, 'USB Drive', 'Storage', 35.00),
                        (517, 'Hard Drive', 'Storage', 140.00),
                        (518, 'Router', 'Networking', 220.00),
                        (519, 'WiFi Extender', 'Networking', 90.00),
                        (520, 'Network Switch', 'Networking', 260.00)
                ) AS p(
                    ProductID,
                    ProductName,
                    Category,
                    UnitPrice
                )
            ),

            stores AS (
                SELECT *
                FROM (
                    VALUES
                        (201, 'USA', 'California', 'Los Angeles'),
                        (202, 'USA', 'Texas', 'Houston'),
                        (203, 'USA', 'New York', 'New York City'),
                        (204, 'Canada', 'Ontario', 'Toronto'),
                        (205, 'Canada', 'Quebec', 'Montreal'),
                        (206, 'Canada', 'British Columbia', 'Vancouver'),
                        (207, 'UK', 'England', 'London'),
                        (208, 'UK', 'Scotland', 'Edinburgh'),
                        (209, 'UK', 'England', 'Manchester'),
                        (210, 'Australia', 'New South Wales', 'Sydney'),
                        (211, 'Australia', 'Victoria', 'Melbourne'),
                        (212, 'Australia', 'Queensland', 'Brisbane'),
                        (213, 'Germany', 'Bavaria', 'Munich'),
                        (214, 'Germany', 'Berlin', 'Berlin'),
                        (215, 'Germany', 'Hesse', 'Frankfurt'),
                        (216, 'France', 'Ile-de-France', 'Paris'),
                        (217, 'France', 'Auvergne-Rhone-Alpes', 'Lyon'),
                        (218, 'France', 'Provence-Alpes-Cote d Azur', 'Marseille')
                ) AS s(
                    StoreID,
                    Country,
                    State,
                    StoreLocation
                )
            ),

            customers AS (
                SELECT *
                FROM (
                    VALUES
                        (1, 'James Wilson'),
                        (2, 'Emma Thompson'),
                        (3, 'Oliver Brown'),
                        (4, 'Sophia Martinez'),
                        (5, 'Noah Johnson'),
                        (6, 'Isabella Garcia'),
                        (7, 'Liam Anderson'),
                        (8, 'Mia Robinson'),
                        (9, 'Ethan Clark'),
                        (10, 'Charlotte Lewis'),
                        (11, 'Lucas Walker'),
                        (12, 'Amelia Hall'),
                        (13, 'Benjamin Young'),
                        (14, 'Harper Allen'),
                        (15, 'Henry King'),
                        (16, 'Evelyn Wright'),
                        (17, 'Alexander Scott'),
                        (18, 'Abigail Green'),
                        (19, 'Daniel Adams'),
                        (20, 'Ella Baker'),
                        (21, 'Matthew Nelson'),
                        (22, 'Grace Carter'),
                        (23, 'Samuel Mitchell'),
                        (24, 'Chloe Perez'),
                        (25, 'David Roberts'),
                        (26, 'Lily Turner'),
                        (27, 'Joseph Phillips'),
                        (28, 'Zoe Campbell'),
                        (29, 'Andrew Parker'),
                        (30, 'Victoria Evans')
                ) AS c(
                    CustomerID,
                    CustomerName
                )
            ),

            orders AS (
                SELECT
                    i,

                    (1 + (i % 20)) AS ProductIndex,

                    (1 + ((i * 7) % 18)) AS StoreIndex,

                    (1 + ((i * 11) % 30)) AS CustomerIndex,

                    (1 + ((i * 13) % 10))::INTEGER AS Quantity,

                    (
                        DATE '2024-01-01' +
                        ((i * 17) % 1096)::INTEGER
                    ) AS OrderDate

                FROM generate_series(1, 10000) AS t(i)
            ),

            sales AS (
                SELECT
                    (10000 + o.i)::INTEGER AS TransactionID,

                    o.OrderDate,

                    c.CustomerID,
                    c.CustomerName,

                    s.StoreID,
                    s.Country,
                    s.State,
                    s.StoreLocation,

                    p.ProductID,
                    p.ProductName,
                    p.Category,

                    o.Quantity,

                    p.UnitPrice,

                    ROUND(
                        o.Quantity * p.UnitPrice,
                        2
                    ) AS TotalAmount,

                    CASE (o.i % 6)
                        WHEN 0 THEN 'Credit Card'
                        WHEN 1 THEN 'Debit Card'
                        WHEN 2 THEN 'PayPal'
                        WHEN 3 THEN 'Bank Transfer'
                        WHEN 4 THEN 'Cash'
                        ELSE 'Apple Pay'
                    END AS PaymentMethod,

                    CASE (o.i % 6)
                        WHEN 0 THEN 'Pending'
                        WHEN 1 THEN 'Processing'
                        WHEN 2 THEN 'Shipped'
                        WHEN 3 THEN 'Delivered'
                        WHEN 4 THEN 'Cancelled'
                        ELSE 'Returned'
                    END AS OrderStatus

                FROM orders o

                JOIN products p
                    ON p.ProductID = 500 + o.ProductIndex

                JOIN stores s
                    ON s.StoreID = 200 + o.StoreIndex

                JOIN customers c
                    ON c.CustomerID = o.CustomerIndex
            )

            SELECT *
            FROM sales
            ORDER BY TransactionID;
        `);

        console.log(
            'Retail sales table created successfully'
        );

    } finally {
        await connection.close();
    }
}

export async function exportRetailSalesParquet() {
    const database = await getDatabase();
    const connection = await database.connect();

    try {
        await connection.query(`
            COPY retail_sales
            TO 'retail_sales.parquet'
            (FORMAT PARQUET);
        `);

        const buffer = await database.copyFileToBuffer(
            'retail_sales.parquet'
        );

        const blob = new Blob(
            [new Uint8Array(buffer)],
            { type: 'application/octet-stream' }
        );

        const url = URL.createObjectURL(blob);

        try {
            const link = document.createElement('a');

            link.href = url;
            link.download = 'retail_sales.parquet';

            document.body.appendChild(link);
            link.click();
            link.remove();

        } finally {
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        console.log('Retail sales Parquet file downloaded');

    } finally {
        await connection.close();
    }
}