import fs from "fs/promises"

export async function  writeFile(argsStr) {
    const {path, content } = JSON.parse(argsStr);
    const dir = path.includes("/")
        ? path.split("/").slice(0, -1).join("/")
        : null;
    
    if(dir) await fs.mkdir(dir, {recursive: true});
    await fs.writeFile(path, content, "utf-8");
    return `Written: ${path}`;
}

export async function createDir(argsStr) {
    const {path} = JSON.parse(argsStr);
    await fs.mkdir(path, {recursive: true});
    return `Created directory: ${path}`;
}

export const tool_map = {
    writeFile,
    createDir,
};