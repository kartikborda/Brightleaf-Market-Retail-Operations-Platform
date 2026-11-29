'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Receipt,
  Scale,
  Tags,
  Building2,
  FileText,
  MessageSquare,
  FolderSync,
} from 'lucide-react';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: BarChart3 },
  { href: '/transactions', label: 'Transactions', icon: Receipt },
  { href: '/reconciliation', label: 'Reconciliation', icon: Scale },
  { href: '/pricing', label: 'Price List', icon: Tags },
  { href: '/accounts', label: 'Business Accounts', icon: Building2 },
  { href: '/invoices', label: 'Invoices (5A)', icon: FileText },
  { href: '/ask', label: 'Ask Your Stores (5B)', icon: MessageSquare },
  { href: '/imports', label: 'Import Audit', icon: FolderSync },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <aside className="w-full md:w-60 bg-slate-900 text-slate-100 shrink-0">
        <div className="p-4 border-b border-slate-800">
          <div className="text-lg font-bold tracking-tight text-emerald-400">
            Brightleaf Market
          </div>
          <div className="text-xs text-slate-400">Retail Operations Platform</div>
        </div>
        <nav className="p-2 flex md:flex-col gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">{children}</main>
    </div>
  );
}
