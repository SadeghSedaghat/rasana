import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-6xl font-bold text-primary">۴۰۴</p>
      <h1 className="text-xl font-semibold">صفحه پیدا نشد</h1>
      <p className="text-sm text-muted">صفحه‌ای که دنبال آن هستید وجود ندارد یا حذف شده است.</p>
      <Button asChild><Link href="/dashboard">بازگشت به داشبورد</Link></Button>
    </div>
  );
}
