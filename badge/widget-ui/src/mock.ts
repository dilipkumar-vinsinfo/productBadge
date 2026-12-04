import type { Product } from './types'

// Sample products for previewing the UI outside Zoho (e.g. https://127.0.0.1:5000/app/widget.html)
export const MOCK_PRODUCTS: Product[] = [
  { id: 'm1', name: 'Classic Cotton T-Shirt', sku: 'TS-001', price: 499, labelPrice: 799, image: null, onSale: true, outOfStock: false, badges: ['New', 'Clearance'] },
  { id: 'm2', name: 'Slim Fit Denim Jeans', sku: 'JN-014', price: 1499, image: null, onSale: false, outOfStock: false, badges: ['Bestsellers'] },
  { id: 'm3', name: 'Leather Wallet', sku: 'WL-220', price: 899, labelPrice: 1199, image: null, onSale: true, outOfStock: false, badges: [] },
  { id: 'm4', name: 'Running Sneakers', sku: 'SN-305', price: 2999, image: null, onSale: false, outOfStock: true, badges: ['Trending'] },
  { id: 'm5', name: 'Canvas Backpack', sku: 'BP-118', price: 1299, image: null, onSale: false, outOfStock: false, badges: [] },
  { id: 'm6', name: 'Wireless Earbuds', sku: 'EB-402', price: 1999, labelPrice: 2499, image: null, onSale: true, outOfStock: false, badges: ['Limited Edition'] },
  { id: 'm7', name: 'Steel Water Bottle', sku: 'WB-076', price: 399, image: null, onSale: false, outOfStock: false, badges: [] }
]
