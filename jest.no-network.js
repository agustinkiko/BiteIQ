// No app test may reach a real server. A test that needs the network mocks fetch itself.
global.fetch = jest.fn(() => Promise.reject(new TypeError("Network request failed: tests have no network")));
