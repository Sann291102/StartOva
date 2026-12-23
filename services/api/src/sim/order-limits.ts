/**
 * The largest numbers an order may carry. Far beyond any real order, and small
 * enough for the columns behind them (a 32-bit integer and DECIMAL(12,2)), so a
 * typing error is refused as a wrong request instead of failing in the database.
 */
export const MAX_ORDER_QUANTITY = 100_000_000;
export const MAX_ORDER_PRICE = 100_000_000;
