import type { MoneyAccount } from "../lib/useFinanceAccounts";

type Props = {
  accounts: MoneyAccount[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
};

/** Dropdown for choosing which finance account (nguồn tiền) receives a payment. */
export default function AccountSelect({
  accounts,
  value,
  onChange,
  label = "Receive Payment Into",
  disabled,
}: Props) {
  return (
    <label>
      <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
        {label}
      </span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-2xl border border-yellow-500/30 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-yellow-400 disabled:opacity-60"
      >
        <option value="">Select account</option>
        {accounts.map((account) => (
          <option key={account.id} value={account.id}>
            {account.name}
          </option>
        ))}
      </select>
    </label>
  );
}
