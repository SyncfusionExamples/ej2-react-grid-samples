import { useEffect, useRef, useState } from 'react';

import {
    GridComponent,
    ColumnsDirective,
    ColumnDirective,
    Inject,
    Page,
    Sort,
    Filter,
    Toolbar,
    Edit,
    Search,
} from '@syncfusion/ej2-react-grids';

import type {
    DataSourceChangedEventArgs,
    DataStateChangeEventArgs
} from '@syncfusion/ej2-react-grids';

import {
    addRetailRecord,
    deleteRetailRecord,
    getRetailSalesData,
    saveRetailBatchChanges,
    updateRetailRecord,
    type GridFilter,
    type GridSearch,
    type GridSort,
    type RetailBatchChanges,
    type RetailRecord
} from './duckdb';

type RetailGridData = {
    result: Record<string, unknown>[];
    count: number;
    revision: number;
};

function App() {
    const [gridData, setGridData] = useState<RetailGridData>({
        result: [],
        count: 0,
        revision: 0
    });
    const dataRevision = useRef(0);

    const loadData = async (
        skip = 0,
        take = 20,
        sorted: GridSort[] = [],
        filters: GridFilter[] = [],
        searches: GridSearch[] = []
    ) => {
        const data = await getRetailSalesData({
            skip,
            take,
            sorted,
            filters,
            searches
        });

        // Syncfusion compares this datasource deeply; bumping revision also settles
        // requests whose result is identical to the currently displayed page.
        setGridData({ ...data, revision: ++dataRevision.current });
    };

    const pendingBatchSave = useRef<Promise<void> | null>(null);

    useEffect(() => {
        void loadData(0, 20).catch((error: unknown) => {
            console.error('DuckDB query failed:', error);
        });
    }, []);

    const handleDataStateChange = (
        state: DataStateChangeEventArgs
    ) => {
        const skip = state.skip ?? 0;
        const take = state.take ?? 20;
        const sorted = (state.sorted ?? []) as GridSort[];
        const filters = (state.where ?? []) as GridFilter[];
        const searches = (state.search ?? []) as GridSearch[];
        void loadData(skip, take, sorted, filters, searches)
            .catch((error: unknown) => {
                console.error('DuckDB query failed:', error);
            });
    };

    const handleDataSourceChanged = (event: DataSourceChangedEventArgs) => {
        const state = event as DataSourceChangedEventArgs & {
            action?: string;
            changes?: RetailBatchChanges;
            promise?: Promise<unknown>;
            state?: DataStateChangeEventArgs;
            endEdit?: () => void;
            cancelEdit?: () => void;
        };

        if (state.requestType === 'batchsave') {
            if (state.changes) {
                const savePromise = saveRetailBatchChanges(state.changes);
                pendingBatchSave.current = savePromise;

                void savePromise
                    .then(() => state.endEdit?.())
                    .catch((error: unknown) => {
                        console.error('DuckDB batch save failed:', error);
                        state.cancelEdit?.();
                    })
                    .finally(() => {
                        if (pendingBatchSave.current === savePromise) {
                            pendingBatchSave.current = null;
                        }
                    });

                return;
            }

            if (!state.promise || !state.state) {
                console.error('Batch refresh did not provide a query state.');
                state.cancelEdit?.();
                return;
            }

            void (async () => {
                try {
                    await pendingBatchSave.current;

                    await loadData(
                        state.state?.skip ?? 0,
                        state.state?.take ?? 20,
                        (state.state?.sorted ?? []) as GridSort[],
                        (state.state?.where ?? []) as GridFilter[],
                        (state.state?.search ?? []) as GridSearch[]
                    );

                    state.endEdit?.();

                } catch (error) {
                    console.error('DuckDB batch refresh failed:', error);
                    state.cancelEdit?.();
                }
            })();
            return;
        }

        if (state.requestType === 'save' && state.action === 'add') {
            void (async () => {
                try {
                    const record = state.data as RetailRecord;

                    const newRecord = {
                        ...record,
                        TotalAmount:
                            Number(record.Quantity) *
                            Number(record.UnitPrice)
                    };

                    await addRetailRecord(newRecord);

                    state.endEdit?.();

                } catch (error) {
                    console.error('DuckDB Add Failed:', error);
                    state.cancelEdit?.();
                }
            })();

            return;
        }

        if (state.requestType === 'delete') {
            void (async () => {
                try {
                    const records = Array.isArray(state.data)
                        ? state.data as RetailRecord[]
                        : [state.data as RetailRecord];

                    await Promise.all(records.map(record =>
                        deleteRetailRecord(Number(record.TransactionID))
                    ));

                    state.endEdit?.();

                } catch (error) {
                    console.error('DuckDB Delete Failed:', error);
                    state.cancelEdit?.();
                }
            })();

            return;
        }

        if (state.requestType === 'save' && state.action === 'edit') {
            void (async () => {
                try {
                    await updateRetailRecord(state.data as RetailRecord);
                    state.endEdit?.();

                } catch (error) {
                    console.error('DuckDB update failed:', error);
                    state.cancelEdit?.();
                }
            })();
        }
    };

    return (
        <div style={{ padding: '20px' }}>
            <GridComponent
                dataSource={gridData}
                allowPaging={true}
                allowSorting={true}
                allowFiltering={true}
                editSettings={{
                    allowAdding: true,
                    allowEditing: true,
                    allowDeleting: true,
                }}
                toolbar={[
                    'Add',
                    'Edit',
                    'Delete',
                    'Update',
                    'Cancel',
                    'Search'
                ]}
                pageSettings={{ pageSize: 20 }}
                dataStateChange={handleDataStateChange}
                dataSourceChanged={handleDataSourceChanged}
                height={450}
            >
                <ColumnsDirective>
                    <ColumnDirective
                        field="TransactionID"
                        headerText="Transaction ID"
                        width="130"
                        type="number"
                        textAlign="Right"
                        isPrimaryKey={true}
                        validationRules={{ required: true, number: true, min: 1 }}
                    />

                    <ColumnDirective
                        field="CustomerName"
                        headerText="Customer Name"
                        width="140"
                        validationRules={{ required: true }}
                    />

                    <ColumnDirective
                        field="OrderDate"
                        headerText="Order Date"
                        format="yyyy-MM-dd"
                        editType="datepickeredit"
                        validationRules={{ required: true }}
                        type="date"
                        width="140"
                    />

                    <ColumnDirective
                        field="Country"
                        headerText="Country"
                        width="120"
                        validationRules={{ required: true }}
                    />

                    <ColumnDirective
                        field="ProductName"
                        headerText="Product"
                        width="140"  
                        validationRules={{ required: true }}                      
                    />

                    <ColumnDirective
                        field="Category"
                        headerText="Category"
                        width="140"                        
                    />

                    <ColumnDirective
                        field="Quantity"
                        headerText="Quantity"
                        width="90"
                        type="number"
                        textAlign="Right"
                        editType='numericedit'
                    />

                    <ColumnDirective
                        field="UnitPrice"
                        headerText="Unit Price"
                        width="120"
                        textAlign="Right"
                        format="C2"
                        editType='numericedit'
                    />

                    <ColumnDirective
                        field="TotalAmount"
                        headerText="Total Amount"
                        width="140"
                        textAlign="Right"
                        format="C2"
                        editType='numericedit'
                        validationRules={{ required: true, number: true, min: 0 }}
                    />

                    <ColumnDirective
                        field="PaymentMethod"
                        headerText="Payment Method"
                        width="140"   
                        validationRules={{ required: true }}                     
                    />

                    <ColumnDirective
                        field="OrderStatus"
                        headerText="Status"
                        width="120"
                    />
                </ColumnsDirective>

                <Inject services={[Page, Sort, Filter, Toolbar, Edit, Search]} />
            </GridComponent>
        </div>
    );
}

export default App;

