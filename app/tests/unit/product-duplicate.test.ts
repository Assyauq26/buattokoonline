import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ read:vi.fn(), create:vi.fn(), receipt:vi.fn(), image:vi.fn(), stage:vi.fn() }));
vi.mock("@/lib/response", () => ({ HttpError: class extends Error { constructor(message:string, public status:number){super(message);} } }));
vi.mock("@/modules/catalog/product-management.service", () => ({
  getManagedProduct:m.read, createManagedProduct:m.create, readProductCreateReceipt:m.receipt,
  assertCatalogPermission:(actor:{isAdmin:boolean;permissions:string[]}, permission:string) => {
    if (!actor.isAdmin || !actor.permissions.includes(permission)) throw new Error("Forbidden");
  },
}));
vi.mock("@/modules/catalog/product-images.service", () => ({readManagedProductImage:m.image}));
vi.mock("@/modules/catalog/staged-product-media", () => ({stageProductMedia:m.stage}));
import { duplicateManagedProduct } from "@/modules/catalog/product-duplicate.service";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { productInputSchema } from "@/modules/catalog/product-management.validation";
const actor={id:"admin",isAdmin:true,permissions:[PERMISSIONS.PRODUCT_CREATE,PERMISSIONS.PRODUCT_READ]};
const ctx={sessionHash:"a".repeat(64),requestId:"00000000-0000-4000-8000-000000000123"};
const revision="2026-12-19T01:00:00.000Z";
function product() {return {
  id:"source",updatedAt:revision,name:"Jeans",slug:"jeans",status:"PUBLISHED",description:"Detail",
  material:"Denim",careInstruction:"Cuci",shippingReturn:"Retur",basePrice:100000,salePrice:90000,
  weightGrams:500,packageLengthMm:300,packageWidthMm:200,packageHeightMm:40,
  categoryId:"category",brandId:"brand",isFeatured:true,isFlashSale:true,reviewCount:7,
  sizeChart:{mode:"image",imageId:"photo"},
  images:[{id:"photo",url:"/api/v1/product-images/photo?object=store/product-images/source/photo.webp",alt:"Depan"}],
  optionImages:[{id:"option-photo",url:"/api/v1/product-images/option-photo?object=store/product-images/source/option-photo.webp",alt:"Biru"}],
  optionGroups:[{id:"color",name:"Warna",allowsImage:true,values:[{id:"blue",value:"Biru",imageId:"option-photo"}]}],
  variants:[{id:"original-sku",sku:"JEANS-BLUE",color:"Biru",size:"",price:100000,salePrice:90000,onHand:25,reserved:2,optionValueIds:["blue"]}],
};}
beforeEach(()=>{vi.clearAllMocks();m.read.mockResolvedValue(product());m.receipt.mockResolvedValue(null);m.image.mockResolvedValue({data:new Uint8Array([1,2,3]),contentType:"image/webp"});m.stage.mockResolvedValue({});m.create.mockResolvedValue({id:"new-product",status:"DRAFT"});});
it("copies product content while remapping every SKU, option and photo without stock or history",async()=>{
  const original=product();m.read.mockResolvedValue(original);
  expect(await duplicateManagedProduct(actor,"source",revision,ctx)).toEqual({id:"new-product",status:"DRAFT"});
  const input=m.create.mock.calls[0][1];
  expect(productInputSchema.safeParse(input).success).toBe(true);
  expect(input.name).toBe("Jeans (Salinan)");expect(input.slug).not.toBe("jeans");
  expect(input.categoryId).toBe("category");expect(input.basePrice).toBe(100000);expect(input.weightGrams).toBe(500);
  expect(input).not.toHaveProperty("status");expect(input).not.toHaveProperty("isFlashSale");expect(input).not.toHaveProperty("reviewCount");expect(input.isFeatured).toBe(false);
  expect(input.variants[0]).not.toHaveProperty("id");expect(input.variants[0]).not.toHaveProperty("reserved");expect(input.variants[0].onHand).toBe(0);
  expect(input.variants[0].sku).not.toBe("JEANS-BLUE");
  expect(input.variants[0].optionValueIds).toEqual([input.optionGroups[0].values[0].id]);
  expect(input.optionGroups[0].values[0].imageId).toBe(input.optionImages[0].id);
  expect(input.sizeChart.imageId).toBe(input.images[0].id);expect(input.images[0].id).not.toBe("photo");
  expect(m.stage).toHaveBeenCalledTimes(2);expect(m.stage.mock.calls[0][2]).toBe(input.images[0].id);
  expect(m.stage.mock.calls[1][5]).toBe("option");
  expect(original.variants[0].onHand).toBe(25);expect(original.images[0].id).toBe("photo");expect(original.variants[0].sku).toBe("JEANS-BLUE");
});
it("reuses completed create receipts before copying any image",async()=>{
  m.receipt.mockResolvedValue({id:"existing-copy",status:"DRAFT"});
  expect((await duplicateManagedProduct(actor,"source",revision,ctx)).id).toBe("existing-copy");
  expect(m.image).not.toHaveBeenCalled();expect(m.create).not.toHaveBeenCalled();
});
it("uses stable media identities for a retried request and new identities for a new click",async()=>{
  await duplicateManagedProduct(actor,"source",revision,ctx);const first=m.create.mock.calls[0][1];
  await duplicateManagedProduct(actor,"source",revision,ctx);expect(m.create.mock.calls[1][1]).toEqual(first);
  await duplicateManagedProduct(actor,"source",revision,{...ctx,requestId:"00000000-0000-4000-8000-000000000456"});
  expect(m.create.mock.calls[2][1].images[0].id).not.toBe(first.images[0].id);
});
it("checks create and read authority before accessing source data",async()=>{
  for(const permissions of [[],[PERMISSIONS.PRODUCT_READ],[PERMISSIONS.PRODUCT_CREATE]])
    await expect(duplicateManagedProduct({...actor,permissions},"source",revision,ctx)).rejects.toThrow("Forbidden");
  expect(m.read).not.toHaveBeenCalled();expect(m.stage).not.toHaveBeenCalled();
});
it("rejects stale source revisions and invalid request identities",async()=>{
  await expect(duplicateManagedProduct(actor,"source","2026-12-18T01:00:00.000Z",ctx)).rejects.toThrow("berubah");
  await expect(duplicateManagedProduct(actor,"source",revision,{...ctx,requestId:"bad"})).rejects.toThrow("tidak valid");
  expect(m.stage).not.toHaveBeenCalled();expect(m.create).not.toHaveBeenCalled();
});
it("does not fetch external photo URLs or create incomplete copies on image failure",async()=>{
  const source=product();source.images[0].url="https://outside.invalid/image.webp";m.read.mockResolvedValue(source);
  await expect(duplicateManagedProduct(actor,"source",revision,ctx)).rejects.toThrow("eksternal");expect(m.image).not.toHaveBeenCalled();
  m.read.mockResolvedValue(product());m.image.mockRejectedValue(new Error("storage unavailable"));
  await expect(duplicateManagedProduct(actor,"source",revision,ctx)).rejects.toThrow("storage unavailable");
  expect(m.create).not.toHaveBeenCalled();
});
it("duplicates text-only simple products without requiring photos",async()=>{
  const source=product();source.images=[];source.optionImages=[];source.optionGroups=[];source.variants[0].optionValueIds=[];source.sizeChart=null as never;
  m.read.mockResolvedValue(source);await duplicateManagedProduct(actor,"source",revision,ctx);
  expect(m.create.mock.calls[0][1].images).toEqual([]);expect(m.create.mock.calls[0][1].optionsEnabled).toBe(false);expect(m.stage).not.toHaveBeenCalled();
});
