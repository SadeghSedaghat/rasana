import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap', {
  variants: {
    variant: {
      default: 'border-primary/30 bg-primary/15 text-indigo-300',
      secondary: 'border-border bg-surface-2 text-muted',
      success: 'border-success/30 bg-success/15 text-green-400',
      warning: 'border-warning/30 bg-warning/15 text-amber-400',
      destructive: 'border-error/30 bg-error/15 text-red-400',
      outline: 'border-border text-foreground',
    },
  },
  defaultVariants: { variant: 'default' },
});
export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
export { badgeVariants };
