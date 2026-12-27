import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested, IsBoolean } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/common.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** Accepts integer strings or numbers; rejects decimals/negative via @IsInt/@Min. */
const toInt = ({ value }: { value: unknown }) => (value === '' || value === null || value === undefined ? undefined : Number(value));

export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
export type ProductStatusDto = (typeof PRODUCT_STATUSES)[number];

export class ProductVariantDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  name?: string;

  @Transform(upperTrim)
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Z0-9._-]+$/, { message: 'SKU may only contain letters, numbers, dot, underscore and hyphen' })
  sku: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  price?: number;

  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  stock: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  attributes?: string[];
}

export class CreateProductDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(200)
  name: string;

  @Transform(upperTrim)
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Z0-9._-]+$/, { message: 'SKU may only contain letters, numbers, dot, underscore and hyphen' })
  sku: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  barcode?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  shortDescription?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description?: string;

  /** Integer amount in the smallest currency unit (IRT). Never a float. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  price: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  compareAtPrice?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  costPrice?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  stock?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(100_000)
  lowStockThreshold?: number;

  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusDto;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  weight?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];
}

export class UpdateProductDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @Transform(upperTrim)
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Z0-9._-]+$/, { message: 'SKU may only contain letters, numbers, dot, underscore and hyphen' })
  sku?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  barcode?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  shortDescription?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  price?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  compareAtPrice?: number | null;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  costPrice?: number | null;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  stock?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(100_000)
  lowStockThreshold?: number;

  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusDto;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  weight?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];
}

export class ProductQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusDto;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  lowStock?: string;

  @IsOptional()
  @IsIn(['createdAt', 'name', 'price', 'stock', 'updatedAt'])
  sortBy?: 'createdAt' | 'name' | 'price' | 'stock' | 'updatedAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class AdjustStockDto {
  /** Signed delta (positive = restock, negative = write-off). */
  @Transform(toInt)
  @IsInt()
  @Min(-10_000_000)
  @Max(10_000_000)
  quantity: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class BulkProductActionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  ids: string[];

  @IsIn(['activate', 'deactivate', 'archive', 'delete', 'adjust_stock'])
  action: 'activate' | 'deactivate' | 'archive' | 'delete' | 'adjust_stock';

  /** Only for action=adjust_stock: signed delta applied to each selected product. */
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(-10_000)
  @Max(10_000)
  quantity?: number;
}

export class ProductImageDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  alt?: string;

  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}
