import { SetMetadata } from '@nestjs/common';

/** Marks a route as bypassing the standard response envelope (files, redirects, CSV…). */
export const RAW_RESPONSE = 'rasana:raw-response';
export const RawResponse = () => SetMetadata(RAW_RESPONSE, true);
