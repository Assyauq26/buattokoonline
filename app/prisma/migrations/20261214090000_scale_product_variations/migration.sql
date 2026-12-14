BEGIN;

-- Keep the existing deferred integrity triggers, but validate only the
-- affected variant for SKU/selection changes. Changes to the dimension
-- structure still validate every variant of the affected product.
CREATE OR REPLACE FUNCTION store_check_product_options()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  pid text;
  variant_id text;
  group_id text;
  enabled boolean;
  group_count integer;
  product_ids text[];
  variant_ids text[];
  group_ids text[];
BEGIN
  IF TG_TABLE_NAME = 'Product' THEN
    product_ids := ARRAY[coalesce(NEW.id, OLD.id)];
  ELSE
    product_ids := ARRAY[OLD."productId", NEW."productId"];
  END IF;

  IF TG_TABLE_NAME = 'ProductVariant' THEN
    variant_ids := ARRAY[OLD.id, NEW.id];
  ELSIF TG_TABLE_NAME = 'ProductVariantOptionValue' THEN
    variant_ids := ARRAY[OLD."variantId", NEW."variantId"];
  ELSIF TG_TABLE_NAME = 'ProductOptionValue' THEN
    group_ids := ARRAY[OLD."groupId", NEW."groupId"];
  END IF;

  FOR pid IN SELECT DISTINCT unnest(product_ids) LOOP
    SELECT "optionsEnabled" INTO enabled FROM "Product" WHERE id = pid;
    IF NOT FOUND THEN CONTINUE; END IF;

    IF TG_TABLE_NAME IN ('Product', 'ProductOptionGroup', 'ProductOptionValue') THEN
      IF EXISTS (
        SELECT 1 FROM "ProductOptionValue" v
        JOIN "ProductOptionGroup" g ON g.id = v."groupId"
        WHERE v."productId" = pid AND v."imageId" IS NOT NULL AND NOT g."allowsImage"
          AND (group_ids IS NULL OR g.id = ANY(group_ids))
      ) THEN
        RAISE EXCEPTION 'Only the image-enabled group can reference images' USING ERRCODE = '23514';
      END IF;
    END IF;

    IF NOT enabled THEN CONTINUE; END IF;

    IF TG_TABLE_NAME IN ('Product', 'ProductOptionGroup', 'ProductVariant') AND (
      NOT EXISTS (SELECT 1 FROM "ProductOptionGroup" WHERE "productId" = pid)
      OR NOT EXISTS (SELECT 1 FROM "ProductVariant" WHERE "productId" = pid)
    ) THEN
      RAISE EXCEPTION 'Custom variations require at least one group and SKU' USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME IN ('Product', 'ProductOptionGroup', 'ProductOptionValue') AND EXISTS (
      SELECT 1 FROM "ProductOptionGroup" g
      WHERE g."productId" = pid AND (group_ids IS NULL OR g.id = ANY(group_ids))
        AND NOT EXISTS (SELECT 1 FROM "ProductOptionValue" v WHERE v."groupId" = g.id)
    ) THEN
      RAISE EXCEPTION 'Option groups require at least one value' USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'ProductOptionValue' THEN CONTINUE; END IF;
    SELECT count(*) INTO group_count FROM "ProductOptionGroup" WHERE "productId" = pid;
    IF variant_ids IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM "ProductVariant" v
        CROSS JOIN LATERAL (
          SELECT count(*) AS selected_count, string_agg(s."valueId", '|' ORDER BY s."valueId" COLLATE "C") AS key
          FROM "ProductVariantOptionValue" s WHERE s."variantId" = v.id
        ) selected
        WHERE v."productId" = pid
          AND (v."combinationKey" IS DISTINCT FROM selected.key OR selected.selected_count <> group_count)
      ) THEN
        RAISE EXCEPTION 'Variant must select exactly one value from every group with its canonical key' USING ERRCODE = '23514';
      END IF;
    ELSE
      FOR variant_id IN SELECT DISTINCT unnest(variant_ids) LOOP
        IF EXISTS (
          SELECT 1 FROM "ProductVariant" v
          CROSS JOIN LATERAL (
            SELECT count(*) AS selected_count, string_agg(s."valueId", '|' ORDER BY s."valueId" COLLATE "C") AS key
            FROM "ProductVariantOptionValue" s WHERE s."variantId" = v.id
          ) selected
          WHERE v.id = variant_id AND v."productId" = pid
            AND (v."combinationKey" IS DISTINCT FROM selected.key OR selected.selected_count <> group_count)
        ) THEN
          RAISE EXCEPTION 'Variant must select exactly one value from every group with its canonical key' USING ERRCODE = '23514';
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

COMMIT;
