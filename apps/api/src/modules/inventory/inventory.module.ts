/**
 * Inventory endpoints are part of the Products module (/products/:id/inventory, /products/:id/inventory/adjust,
 * bulk adjust_stock) since inventory transactions are always scoped to a product. The InventoryTransaction
 * ledger is written inside the same database transaction as every stock change (products, orders, sync).
 */
import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';

@Module({ imports: [ProductsModule], exports: [ProductsModule] })
export class InventoryModule {}
