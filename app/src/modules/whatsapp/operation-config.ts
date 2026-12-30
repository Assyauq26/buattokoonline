/** Pure feature switch: checkout policy must not load browser/session services. */
export const waOperationsEnabled = () => process.env.STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED === "1";
