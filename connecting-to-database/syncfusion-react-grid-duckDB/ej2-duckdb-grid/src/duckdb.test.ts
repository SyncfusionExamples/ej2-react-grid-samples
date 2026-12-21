import {
    initializeRetailSalesTable,
    executeQuery
} from './duckdb';

async function testRetailSales() {
    try {
        await initializeRetailSalesTable();

        const records = await executeQuery(`
            SELECT *
            FROM retail_sales
            ORDER BY TransactionID
            LIMIT 10
        `);

        console.log('Retail Sales Records:', records);

        const columns = await executeQuery(`
            DESCRIBE retail_sales
        `);

        console.log('Retail Sales Columns:', columns);

        const count = await executeQuery(`
            SELECT COUNT(*) AS TotalRecords
            FROM retail_sales
        `);

        console.log('Retail Sales Count:', count);

    } catch (error) {
        console.error('Retail Sales Test Failed:', error);
    }
}

testRetailSales();

