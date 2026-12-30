import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
const m=vi.hoisted(()=>({findFirst:vi.fn(),putObject:vi.fn(),getObject:vi.fn(),removeObject:vi.fn(),rateLimit:vi.fn(),normalizeLogo:vi.fn()}));
vi.mock("@/lib/prisma",()=>({prisma:{category:{findFirst:m.findFirst}}}));
vi.mock("@/lib/storage",()=>({STORAGE_APP:"store",putObject:m.putObject,getObject:m.getObject,removeObject:m.removeObject}));
vi.mock("@/modules/appearance/media",()=>({normalizeLogo:m.normalizeLogo}));
vi.mock("@/modules/appearance/service",()=>({rateLimit:m.rateLimit}));
import {categoryImageUrl,readCategoryImage,saveCategoryImage,discardUnusedCategoryImage} from "@/modules/catalog/category-images";
const id="00000000-0000-4000-8000-000000000001", url="/api/v1/category-images/"+id, path="store/store-branding/category-images/"+id+".webp";
beforeEach(()=>{vi.resetAllMocks();});
describe("category image storage",()=>{
  it("stores only normalized artwork at a server-generated isolated path",async()=>{
    const input=new Uint8Array([1]), normalized=new Uint8Array([2]);
    m.normalizeLogo.mockResolvedValue(normalized);
    const url=await saveCategoryImage("actor",input,"image/png");
    const id=url.split("/").at(-1)!;
    expect(categoryImageUrl(id)).toBe(url);
    expect(m.rateLimit).toHaveBeenCalledWith("actor","category-image",20,3600);
    expect(m.normalizeLogo).toHaveBeenCalledWith(input,"image/png");
    expect(m.putObject).toHaveBeenCalledWith("store/store-branding/category-images/"+id+".webp",normalized,"image/webp");
  });
  it("rejects invalid or unreferenced IDs before reading storage",async()=>{
    await expect(readCategoryImage("../secrets")).rejects.toMatchObject({status:404});
    m.findFirst.mockResolvedValue(null);
    await expect(readCategoryImage(id)).rejects.toMatchObject({status:404});
    expect(m.getObject).not.toHaveBeenCalled();
    m.findFirst.mockResolvedValue({id:"cat"});
    m.getObject.mockResolvedValue({data:new Uint8Array([1]),contentType:"image/webp"});
    await readCategoryImage(id);
    expect(m.findFirst).toHaveBeenCalledWith({where:{imageUrl:url},select:{id:true}});
    expect(m.getObject).toHaveBeenCalledWith(path);
  });
  it("never removes referenced or legacy images; removes only managed unreferenced ones",async()=>{
    m.findFirst.mockResolvedValue({id:"cat"});
    await discardUnusedCategoryImage(url);
    await discardUnusedCategoryImage("https://external.example/old.png");
    expect(m.removeObject).not.toHaveBeenCalled();
    m.findFirst.mockResolvedValue(null);
    await discardUnusedCategoryImage(url);
    expect(m.removeObject).toHaveBeenCalledWith(path);
  });
  it("does not write invalid images",async()=>{
    m.normalizeLogo.mockRejectedValue(new Error("Invalid image"));
    await expect(saveCategoryImage("actor",new Uint8Array([1]),"image/svg+xml")).rejects.toThrow("Invalid image");
    expect(m.putObject).not.toHaveBeenCalled();
  });
});
