import React from 'react';

interface ButtonProps {
  children: React.ReactNode;
  variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  className?: string;
  onClick?: () => void;
}

export const Button: React.FC<ButtonProps> = ({ 
  children, 
  variant = 'default', 
  size = 'default', 
  className = '', 
  onClick 
}) => {
  return (
    <button 
      className={`inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${
        variant === 'default' ? 'bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500' :
        variant === 'destructive' ? 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500' :
        variant === 'outline' ? 'border border-gray-300 bg-white hover:bg-gray-50 focus:ring-blue-500' :
        variant === 'secondary' ? 'bg-gray-100 text-gray-900 hover:bg-gray-200 focus:ring-gray-500' :
        variant === 'ghost' ? 'hover:bg-gray-100 focus:ring-gray-500' :
        'text-blue-600 underline-offset-4 hover:underline focus:ring-blue-500'
      } ${
        size === 'sm' ? 'h-9 px-3' :
        size === 'lg' ? 'h-11 px-8' :
        size === 'icon' ? 'h-10 w-10' :
        'h-10 px-4 py-2'
      } ${className}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
};