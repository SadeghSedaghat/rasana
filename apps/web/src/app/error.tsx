'use client';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error.message); }, [error]);
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">مشکلی پیش آمد</h1>
      <p className="text-sm text-muted">در نمایش این بخش خطایی رخ داد. لطفاً دوباره تلاش کنید.</p>
      <Button onClick={reset}>تلاش مجدد</Button>
    </div>
  );
}
