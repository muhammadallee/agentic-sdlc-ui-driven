import { describe, expect, it } from 'vitest';
import { differences, fingerprintOf, structureText, tableName, tablesChangedBy, type ExistingTable, type SchemaStructure } from '../src/oracle/structure.ts';

const orders: ExistingTable = {
  name: 'ORDERS',
  columns: [{ name: 'ID', type: 'NUMBER(19)', nullable: false }, { name: 'CUSTOMER_ID', type: 'NUMBER(19)', nullable: false }, { name: 'NOTE', type: 'VARCHAR2(200 CHAR)', nullable: true }],
  primary_key: ['ID'], unique: [], foreign_keys: [{ name: 'FK_CUSTOMER', columns: ['CUSTOMER_ID'], references: 'CUSTOMERS' }],
};
const customers: ExistingTable = { name: 'CUSTOMERS', columns: [{ name: 'ID', type: 'NUMBER(19)', nullable: false }], primary_key: ['ID'], unique: [], foreign_keys: [] };
const schema = (...tables: ExistingTable[]): SchemaStructure => ({ schema: 'SHOP', tables });

describe('the structure of an existing schema', () => {
  it('is the same in whatever order the tables are listed', () => {
    expect(fingerprintOf(schema(orders, customers))).toBe(fingerprintOf(schema(customers, orders)));
    expect(differences(schema(orders, customers), schema(customers, orders))).toEqual([]);
  });
  it('says what changed, table by table', () => {
    const [id, customer, note] = orders.columns as [typeof orders.columns[0], typeof orders.columns[0], typeof orders.columns[0]];
    const changed = { ...orders, columns: [id, { ...customer, nullable: true }, { ...note, type: 'CLOB' }, { name: 'STATE', type: 'VARCHAR2(20 BYTE)', nullable: true }], foreign_keys: [] };
    expect(differences(schema(orders, customers), schema(changed, { ...customers, name: 'CLIENTS' }))).toEqual([
      'CUSTOMERS is gone.',
      'ORDERS: CUSTOMER_ID may now be empty.',
      'ORDERS: NOTE was VARCHAR2(200 CHAR) and is now CLOB.',
      'ORDERS: there is a new column STATE, VARCHAR2(20 BYTE).',
      'ORDERS: it no longer has (CUSTOMER_ID) refers to CUSTOMERS.',
      'CLIENTS is new.',
    ]);
  });
  it('never hides a difference that has no sentence of its own', () => {
    expect(differences(schema(orders), schema({ ...orders, columns: [...orders.columns].reverse() }))).toEqual(['The order of columns or the name of a key is different.']);
  });
  it('is one line for each table for the agents', () => {
    expect(structureText(schema(orders, customers))).toBe('CUSTOMERS: ID NUMBER(19) not null; primary key (ID)\nORDERS: ID NUMBER(19) not null, CUSTOMER_ID NUMBER(19) not null, NOTE VARCHAR2(200 CHAR); primary key (ID); (CUSTOMER_ID) refers to CUSTOMERS');
    expect(structureText(schema())).toBe('The schema has no tables.');
  });
  it.each([['orders', 'ORDERS'], ['shop.orders', 'ORDERS'], ['"Orders"', 'Orders'], ['SHOP."Orders"', 'Orders']])('reads the name %s', (written, name) => {
    expect(tableName(written)).toBe(name);
  });
});

describe('what a database script changes', () => {
  it.each([
    ['ALTER TABLE orders ADD state VARCHAR2(20);', ['ORDERS']],
    ['alter table shop.orders\n  drop column note;\ndrop table "Old" purge;', ['ORDERS', 'Old']],
    ['CREATE UNIQUE INDEX ix_orders ON orders (note);', ['ORDERS']],
    ['UPDATE orders o SET note = \'x\'; DELETE FROM customers WHERE id = 1; TRUNCATE TABLE logs;', ['CUSTOMERS', 'LOGS', 'ORDERS']],
    ['RENAME orders TO old_orders;', ['ORDERS']],
    ['CREATE OR REPLACE TRIGGER t BEFORE INSERT ON orders FOR EACH ROW BEGIN NULL; END;', ['ORDERS']],
    ['CREATE TABLE returns (id NUMBER, order_id NUMBER REFERENCES orders(id));', []],
    ['-- ALTER TABLE orders\n/* DROP TABLE customers */ SELECT \'ALTER TABLE logs\' FROM dual;', []],
  ])('%s', (script, tables) => {
    expect(tablesChangedBy(script)).toEqual(tables);
  });
});
