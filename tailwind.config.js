const config = {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "'Geist Variable'",
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          "'Segoe UI'",
          'sans-serif',
        ],
        mono: [
          "'Geist Mono Variable'",
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        primary: {
          50: '#fff3ed',
          100: '#ffe3d5',
          200: '#ffc2a8',
          300: '#ff9970',
          400: '#f77442',
          500: '#e85925',
          600: '#cc4718',
          700: '#a63711',
          800: '#7c2a0f',
          900: '#4c1b0c',
          950: '#2c1008',
        },
        surface: {
          50: '#f4f4f5',
          100: '#e6e6e8',
          200: '#c8c8ce',
          300: '#b0b0ba',
          400: '#9494a0',
          500: '#676773',
          600: '#46464f',
          700: '#2c2c33',
          800: '#1c1c20',
          850: '#17171b',
          900: '#131316',
          950: '#0c0c0e',
        },
      },
    },
  },
  plugins: [],
};

module.exports = config;
