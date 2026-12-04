-- source/Networker/Internal/Value.luau
--!strict

export type Key = string | number
export type Scalar = boolean | number | string | buffer | Vector2 | Vector3
export type Table = { read [Key]: Value }
export type Value = Scalar | Table | nil

return table.freeze({})
