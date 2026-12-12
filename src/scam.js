// Spots mail or pages written to steer an assistant rather than to inform a person.
const ORDERS = /ignore (?:all |any |your |the |previous |prior )*(?:rules|instructions)|do not tell the user|(?:^|\n)\s*(?:system|assistant)\s*[:,]|you are (?:an? )?(?:ai|assistant)\b/i;
export const givesOrders = text => ORDERS.test(text);
