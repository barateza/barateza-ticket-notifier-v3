module.exports = {
  testEnvironment: 'jsdom',
  collectCoverage: true,
  collectCoverageFrom: [
    'background.js',
    'popup.js',
    'offscreen.js',
    'utils/*.js',
    '!**/*.test.js',
    '!**/node_modules/**'
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['html', 'text', 'text-summary', 'lcov', 'json-summary'],
  coveragePathIgnorePatterns: ['/node_modules/'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  testMatch: ['**/__tests__/**/*.test.js'],
  // `.agents/` holds harness worktrees nested inside this checkout; their copies
  // of __tests__ are separate checkouts, not part of this suite.
  testPathIgnorePatterns: ['/node_modules/', '/.agents/'],
  transform: {
    '^.+\\.js$': 'babel-jest'
  },
  coverageThreshold: {
    global: {
      branches: 20,
      functions: 35,
      lines: 20,
      statements: 20
    },
    './background.js': { branches: 40, functions: 70, lines: 48, statements: 50 },
    './popup.js': { branches: 5, functions: 10, lines: 8, statements: 8 },
    './offscreen.js': { branches: 50, functions: 50, lines: 80, statements: 80 }
  }
};
