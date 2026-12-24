import React, { useState, useEffect, useRef } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface EditableTextProps {
  value: string | number;
  onChange: (value: string) => void;
  className?: string;
  multiline?: boolean;
  type?: 'text' | 'number';
  placeholder?: string;
  disabled?: boolean;
}

export function EditableText({
  value,
  onChange,
  className,
  multiline = false,
  type = 'text',
  placeholder = '',
  disabled = false
}: EditableTextProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [tempValue, setTempValue] = useState(String(value));
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

  useEffect(() => {
    setTempValue(String(value));
  }, [value]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isEditing]);

  const handleBlur = () => {
    setIsEditing(false);
    onChange(tempValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !multiline) {
      handleBlur();
    }
    if (e.key === 'Escape') {
      setTempValue(String(value));
      setIsEditing(false);
    }
  };

  if (isEditing && !disabled) {
    if (multiline) {
      return (
        <textarea
          ref={inputRef as any}
          value={tempValue}
          onChange={(e) => setTempValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={cn(
            "w-full bg-blue-50 border border-blue-300 rounded px-1 py-0.5 outline-none resize-none",
            className
          )}
          rows={3}
        />
      );
    }
    return (
      <input
        ref={inputRef as any}
        type={type}
        value={tempValue}
        onChange={(e) => setTempValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={cn(
          "w-full bg-blue-50 border border-blue-300 rounded px-1 py-0.5 outline-none",
          className
        )}
      />
    );
  }

  return (
    <div
      onClick={() => !disabled && setIsEditing(true)}
      className={cn(
        "cursor-text min-h-[1.2em] px-1 py-0.5 transition-colors group relative",
        !disabled && "hover:bg-gray-50",
        value === '' && !disabled && "bg-gray-100/50 rounded",
        className
      )}
    >
      {value === '' ? (
        <span className="text-gray-400 italic text-xs">{placeholder}</span>
      ) : (
        String(value).split('\n').map((line, i) => (
          <div key={i}>{line || '\u00A0'}</div>
        ))
      )}
      {!disabled && (
        <div className="absolute top-0 right-0 p-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
          <svg className="w-3 h-3 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
        </div>
      )}
    </div>
  );
}
