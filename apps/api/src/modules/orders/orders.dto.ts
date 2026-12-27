import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ORDER_STATUSES, OrderStatusValue } from '@rasana/shared';
import { PaginationQueryDto } from '../../common/dto/common.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const toInt = ({ value }: { value: unknown }) => (value === '' || value === null || value === undefined ? undefined : Number(value));

export class OrderItemInputDto {
  @IsUUID()
  productId: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;
}

export class CreateOrderDto {
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  shippingMethod?: string;

  /** Shipping fee entered by the operator. Product prices and totals are always computed server-side. */
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  shippingTotal?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  discountTotal?: number;

  @IsOptional()
  @IsIn(['CASH_ON_DELIVERY', 'ONLINE', 'CARD_TO_CARD', 'BANK_TRANSFER', 'OTHER'])
  paymentMethod?: 'CASH_ON_DELIVERY' | 'ONLINE' | 'CARD_TO_CARD' | 'BANK_TRANSFER' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  shippingAddress?: {
    name?: string;
    phone?: string;
    city?: string;
    address?: string;
    postalCode?: string;
  };

  /** When true the order is created as CONFIRMED and stock is decremented immediately. Default: PENDING. */
  @IsOptional()
  confirm?: boolean;
}

export class OrderQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(ORDER_STATUSES as unknown as string[])
  status?: OrderStatusValue;

  @IsOptional()
  @IsIn(['UNPAID', 'PAID', 'FAILED', 'REFUNDED'])
  paymentStatus?: string;

  @IsOptional()
  @IsIn(['MANUAL', 'BASALAM', 'WOOCOMMERCE', 'SHOPIFY'])
  source?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['placedAt', 'total', 'createdAt', 'orderNumber'])
  sortBy?: 'placedAt' | 'total' | 'createdAt' | 'orderNumber';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class UpdateOrderStatusDto {
  @IsIn(ORDER_STATUSES as unknown as string[])
  status: OrderStatusValue;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingCode?: string;

  /** Required when shipping a marketplace order: Basalam shipping method name (e.g. TIPAX, POSTEX). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  shippingMethod?: string;
}

export class UpdateOrderShippingDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  shippingMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  shippingAddress?: {
    name?: string;
    phone?: string;
    city?: string;
    address?: string;
    postalCode?: string;
  };
}

export class RecordPaymentDto {
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  amount: number;

  @IsIn(['CASH_ON_DELIVERY', 'ONLINE', 'CARD_TO_CARD', 'BANK_TRANSFER', 'OTHER'])
  method: 'CASH_ON_DELIVERY' | 'ONLINE' | 'CARD_TO_CARD' | 'BANK_TRANSFER' | 'OTHER';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  reference?: string;
}

export class RefundOrderDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class OrderNumberParam {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  orderNumber: string;
}
