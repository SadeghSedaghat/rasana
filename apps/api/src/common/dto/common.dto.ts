import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_PAGE_SIZE } from '@rasana/shared';

export class PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  perPage: number = 20;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export function pageArgs(query: { page?: number; perPage?: number }): { page: number; perPage: number; skip: number; take: number } {
  const page = Math.max(1, Number(query.page) || 1);
  const perPage = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.perPage) || 20));
  return { page, perPage, skip: (page - 1) * perPage, take: perPage };
}

export function paginated<T>(items: T[], total: number, page: number, perPage: number) {
  return { items, meta: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) } };
}
