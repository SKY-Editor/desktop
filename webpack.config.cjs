const path = require('path');
const {DefinePlugin} = require('webpack');
const CopyWebpackPlugin = require('copy-webpack-plugin');

// 桌面壳不再编译 desktop/node_modules 里的上游 scratch-gui，而是编译主仓库同一份界面源码。
// 两端界面因此自动同步；桌面独有的东西只留在 src-main / src-preload / src-renderer-webpack 和
// scratch-gui/src/platform/host.js。
const FORK_ROOT = path.resolve(__dirname, '../scratch-gui');
const FORK_SRC = path.join(FORK_ROOT, 'src');
const FORK_MODULES = path.join(FORK_ROOT, 'node_modules');
const DESKTOP_MODULES = path.resolve(__dirname, 'node_modules');

const base = {
    mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    devtool: process.env.NODE_ENV === 'production' ? false : 'cheap-source-map',
    target: 'web',
    module: {
        rules: [
            {
                test: /\.mjs$/,
                include: [FORK_MODULES],
                type: 'javascript/auto'
            },
            {
                // 这些包发布的是未降级的 ESM（.mjs），需要过一遍 babel
                test: /\.m?js$/,
                include: [
                    path.join(FORK_MODULES, 'fractch'),
                    path.join(FORK_MODULES, 'just-bash'),
                    path.join(FORK_MODULES, '@xterm/xterm'),
                    path.join(FORK_MODULES, '@xterm/addon-fit'),
                    path.join(FORK_MODULES, 'lucide-react'),
                    path.join(FORK_MODULES, 'yjs'),
                    path.join(FORK_MODULES, 'lib0'),
                    path.resolve('E:/秦始皇计划/第三方编辑器临时存放文件/Bilup/accounts-sdk')
                ],
                loader: 'babel-loader',
                options: {
                    babelrc: false,
                    configFile: false,
                    presets: ['@babel/preset-env']
                }
            },
            {
                test: /\.jsx?$/,
                loader: 'babel-loader',
                options: {
                    presets: ['@babel/preset-env', '@babel/preset-react']
                }
            },
            {
                test: /\.(svg|png|wav|gif|jpg|mp3|woff2|woff|ttf|eot|otf|hex)$/,
                loader: 'file-loader',
                options: {
                    outputPath: 'static/assets/',
                    esModule: false
                }
            },
            {
                test: /\.css$/,
                use: [
                    {
                        loader: 'style-loader'
                    },
                    {
                        loader: 'css-loader',
                        options: {
                            modules: true,
                            importLoaders: 1,
                            localIdentName: '[name]_[local]_[hash:base64:5]',
                            camelCase: true
                        }
                    },
                    {
                        loader: 'postcss-loader',
                        options: {
                            postcssOptions: {
                                plugins: [
                                    'postcss-import',
                                    'postcss-simple-vars',
                                    'autoprefixer'
                                ]
                            }
                        }
                    }
                ]
            }
        ]
    }
}

module.exports = [
    {
        ...base,
        output: {
            path: path.resolve(__dirname, 'dist-renderer-webpack/editor/gui'),
            filename: 'index.js'
        },
        entry: './src-renderer-webpack/editor/gui/index.jsx',
        plugins: [
            new DefinePlugin({
                'process.env.ROOT': '""',
                'process.env.ROUTING_STYLE': '"wildcard"'
            }),
            new CopyWebpackPlugin({
                patterns: [
                    {
                        from: path.join(FORK_MODULES, 'scratch-blocks/media'),
                        to: 'static/blocks-media/default'
                    },
                    {
                        from: path.join(FORK_MODULES, 'scratch-blocks/media'),
                        to: 'static/blocks-media/high-contrast'
                    },
                    {
                        from: path.join(FORK_SRC, 'lib/themes/blocks/high-contrast-media/blocks-media'),
                        to: 'static/blocks-media/high-contrast',
                        force: true
                    },
                    {
                        from: path.join(FORK_ROOT, 'static', 'images'),
                        to: 'images'
                    },
                    {
                        from: path.join(FORK_ROOT, 'static', 'microbit'),
                        to: 'microbit'
                    },
                    {
                        from: path.join(FORK_ROOT, 'static', 'penguinmod'),
                        to: 'penguinmod'
                    },
                    {
                        // /static/skyeditor-agent.js 等与 GUI 同源的静态资源（相对 gui.html 解析）
                        from: path.join(FORK_ROOT, 'static'),
                        to: 'static',
                        noErrorOnMissing: true
                    },
                    {
                        // 扩展制作器 iframe（gui/static/skyeditor-extensions-editor/index.html）
                        from: path.resolve(__dirname, '../skyeditor-extensions-editor'),
                        to: 'static/skyeditor-extensions-editor',
                        globOptions: {
                            ignore: ['.git/**', 'scripts/**', '**/*.md', '**/.gitignore']
                        },
                        noErrorOnMissing: true
                    },
                    {
                        // 声音 / MIDI 编辑器 iframe（gui/static/sky-sound-editor/index.html）
                        from: path.resolve(__dirname, '../sky-sound-editor/dist'),
                        to: 'static/sky-sound-editor',
                        noErrorOnMissing: true
                    },
                    {
                        context: 'src-renderer-webpack/editor/gui/',
                        from: '*.html'
                    }
                ]
            })
        ],
        resolve: {
            // 先找主仓库 fork 的依赖，再退回桌面自己的
            symlinks: false,
            modules: [FORK_MODULES, DESKTOP_MODULES, 'node_modules'],
            extensions: ['.js', '.jsx', '.json', '.mjs'],
            alias: {
                // 关键：所有 scratch-gui 引用（含 reducers 这类子路径）都落到主仓库源码
                'scratch-gui$': path.join(FORK_SRC, 'index.js'),
                'scratch-gui': FORK_ROOT,

                // 同一份 React，避免 fork 与壳各带一份导致 hooks 失效
                'react$': path.join(DESKTOP_MODULES, 'react'),
                'react-dom$': path.join(DESKTOP_MODULES, 'react-dom'),
                'react-dom/server$': path.join(DESKTOP_MODULES, 'react-dom/server.js'),
                'react/jsx-runtime$': path.join(DESKTOP_MODULES, 'react/jsx-runtime.js'),
                'react-redux$': path.join(DESKTOP_MODULES, 'react-redux'),
                'redux$': path.join(DESKTOP_MODULES, 'redux'),
                'prop-types$': path.join(DESKTOP_MODULES, 'prop-types'),

                // 主仓库 webpack.config.js 的别名表，缺一个就解析不了 bilup-ui
                'text-encoding$': path.join(FORK_SRC, 'lib/tw-text-encoder'),
                'scratch-render-fonts$': path.join(FORK_SRC, 'lib/tw-scratch-render-fonts'),
                'lucide-react$': path.join(FORK_MODULES, 'lucide-react/dist/cjs/lucide-react.js'),
                '@bilup/scratch-l10n$': path.join(FORK_MODULES, '@turbowarp/scratch-l10n/dist/l10n.js'),
                '@bilup/scratch-l10n/locales/editor-msgs': path.join(FORK_MODULES, '@turbowarp/scratch-l10n/locales/editor-msgs.js'),
                '@bilup/scratch-storage$': path.join(FORK_MODULES, '@turbowarp/scratch-storage/dist/node/scratch-storage.js'),
                '@bilup/scratch-svg-renderer$': path.join(FORK_MODULES, '@turbowarp/scratch-svg-renderer'),
                'rotur-sdk$': 'E:/秦始皇计划/第三方编辑器临时存放文件/Bilup/accounts-sdk/dist/index.js',
                'jszip$': path.join(FORK_MODULES, '@turbowarp/jszip'),
                'just-bash$': path.join(FORK_MODULES, 'just-bash/dist/bundle/browser.js'),
                'node:module': path.join(FORK_SRC, 'bilup-ui/lib/generated/node-module-stub.js'),
                'node:zlib': path.join(FORK_SRC, 'bilup-ui/lib/generated/node-module-stub.js'),
                'node:async_hooks': path.join(FORK_SRC, 'bilup-ui/lib/generated/node-module-stub.js'),
                'node:dns': path.join(FORK_SRC, 'bilup-ui/lib/generated/node-module-stub.js'),
                '@microbit-hex-url$': path.join(FORK_SRC, 'bilup-ui/lib/generated/microbit-hex-url.js')
            }
        }
    },

    {
        ...base,
        output: {
            path: path.resolve(__dirname, 'dist-renderer-webpack/editor/addons'),
            filename: 'index.js'
        },
        entry: './src-renderer-webpack/editor/addons/index.jsx',
        plugins: [
            new CopyWebpackPlugin({
                patterns: [
                    {
                        context: 'src-renderer-webpack/editor/addons/',
                        from: '*.html'
                    }
                ]
            })
        ]
    }
];
