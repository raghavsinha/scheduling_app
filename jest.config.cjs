module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/infra', '<rootDir>/client'],
  testMatch: ['**/*.spec.ts'],
  clearMocks: true,
  transform: {
    '^.+\\.ts$': 'ts-jest',
    // `cookie` (used by Fastify's inject via light-my-request) ships ESM only; Jest's
    // CommonJS runtime cannot load it, so compile just that package. Node itself is fine.
    '^.+[\\\\/]node_modules[\\\\/]cookie[\\\\/].+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs' } }],
  },
  transformIgnorePatterns: ['[\\\\/]node_modules[\\\\/](?!cookie[\\\\/])'],
};
