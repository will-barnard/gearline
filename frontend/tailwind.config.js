/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#f0f4ff',
          100: '#dce5ff',
          // 300/400 were used across the app (links, hovers) but never defined,
          // so those classes generated nothing.
          300: '#97aaf9',
          400: '#6b85f5',
          500: '#4361ee',
          600: '#3451d1',
          700: '#2840b7',
          900: '#1a2b7a'
        }
      }
    }
  },
  plugins: []
}
