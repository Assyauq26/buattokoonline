# Duplicate product

In Admin → Products, open a product's action menu and choose **Duplikat produk**.
Users need both product read and product create permissions. The action opens the
new draft in the existing product editor.

Copied: name with “(Salinan)”, description, material/care/return information,
regular prices, category, brand, shipping dimensions/weight, option groups,
variant selections, local gallery/option photos and size chart.

Reset: status to DRAFT, featured flag to false, new slug, SKU and option/media
identities, and zero inventory. Orders, reviews, reservations, inventory history,
wishlist associations and Flash Sale campaigns are not copied. Existing product
data is read only.

Local photos are copied into session-owned staged media and finalized by the
normal product-create transaction. Copy edits/deletion cannot remove the original
product's photos. External photo URLs are not fetched: products using those links
show an instruction to upload their photos into store storage before duplication.
Uncommitted staged files follow the existing expiry/cleanup lifecycle.

The client retains one request ID while retrying an uncertain result. Stable
media IDs and the existing product-create receipt prevent the same request from
creating a second product. A changed source revision requires reloading the list.

No Prisma migration is required.
