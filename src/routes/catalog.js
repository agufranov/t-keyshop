import { all } from '../db.js';

export function registerCatalogRoutes(router) {
  router.get('/api/catalog', () => ({
    products: all(
      `SELECT sku, name, type, price, old_price, currency, image
         FROM products
        ORDER BY sort`,
    ),
  }));
}
