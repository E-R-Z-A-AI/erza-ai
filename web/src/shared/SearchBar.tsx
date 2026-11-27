import { useDeferredValue, useState } from 'react';
import { SearchInput } from './ui.tsx';

export function useSearch() {
  const [query, setQuery] = useState('');
  return { query, setQuery, words: useDeferredValue(query).trim().toLowerCase() };
}

export function SearchBar({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return <div className="flex" onKeyDown={(e) => { if (e.key === 'Escape') onChange(''); }}><SearchInput value={value} onChange={onChange} placeholder={placeholder} label={label} /></div>;
}
