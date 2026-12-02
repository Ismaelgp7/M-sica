/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: { neon: '#00f5d4', pink: '#ff2e93', violet: '#9b5cff' },
    },
  },
  plugins: [],
}
