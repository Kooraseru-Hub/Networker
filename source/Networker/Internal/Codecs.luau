-- source/Networker/Internal/Codecs.luau
--!strict

const Discover = require("./Discovery")
const ValidateCodec = require("./Codec")

return Discover(script.Parent.Parent.Types, ValidateCodec)
